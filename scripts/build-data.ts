/**
 * Builds every star-schema CSV in /data from the generated data.
 * GitHub Actions runs this on each push; Power BI and the web app read the resulting files.
 */
import { join } from "node:path";
import { formatCents, sum } from "../src/engine/money";
import { addMonths, monthOf, periodRange, yearOf } from "../src/engine/period";
import { generate } from "../src/engine/generate";
import { keyOf, reconcileAsOf, type ReconcileOptions } from "../src/engine/reconcile";
import { readCsv, writeCsv as saveCsv } from "../src/engine/csv";
import {
  ACCOUNTS, BUSINESS_UNITS, COMPANY, ENGINE_ACCOUNTS, ENTITIES, FIRST_ACTUAL, IT_FUNCTIONS, LAST_ACTUAL, LAST_FORECAST, PORTFOLIOS, costCenterCode,
} from "../src/engine/masterdata";
import { OUTLOOK_END, assetStatus, runAssets, timeTracking } from "../src/engine/assets";
import type { Period } from "../src/engine/period";
import { allocationKeys, showback } from "../src/engine/showback";
import {
  DEFAULT_METHODS, GROSS_ACCOUNTS, STAT_METHODS, backtest, compareToActuals, forecastVersion, historySeries, pipelineBacktest,
  forecastGross, seriesForBacktest, statForecast, versionId, type Method, type VersionInput, type VersionResult,
} from "../src/engine/forecast";
import { DEMO_SCENARIOS, costByYear, describeDriver, runScenario } from "../src/engine/scenarios";
import { outlookRange, parseRisks, riskMonths } from "../src/engine/risks";
import { brokenLocks, lockOf, readLocks } from "./locks";

const DATA = join(import.meta.dirname, "..", "data");
const APPROVALS = join(import.meta.dirname, "..", "config", "approved_reviews.csv");
const METHODS = join(import.meta.dirname, "..", "config", "forecast_methods.csv");
const RISKS = join(import.meta.dirname, "..", "config", "risks_opportunities.csv");
const out = (f: string) => join(DATA, f);
const money = formatCents;
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function build(options: { write?: boolean } = {}) {
  const writeCsv: typeof saveCsv = options.write === false ? () => {} : saveCsv;
  const d = generate();
  const fxAvg = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  // FP&A approvals count from the close at which they were given, so a later approval never changes a locked version.
  const approvalRows = readCsv(APPROVALS);
  const approvalsAsOf = (cutoff: Period) => new Set(approvalRows.filter((r) => r.approved_close! <= cutoff)
    .map((r) => keyOf({ entity: r.entity!, account: r.account!, costCenter: r.cost_center!, period: r.period! })));
  // Forecast method per account as of a cutoff: the latest row whose effective_from is on or before it.
  const methodConfig = readCsv(METHODS).sort((a, b) => a.effective_from!.localeCompare(b.effective_from!));
  const methodsAsOf = (cutoff: Period): Record<string, Method> => ({
    ...DEFAULT_METHODS, ...Object.fromEntries(methodConfig.filter((r) => r.effective_from! <= cutoff).map((r) => [r.account!, r.method as Method])),
  });
  const reconOptions = (cutoff: Period): ReconcileOptions => ({
    mapAccount: d.mapAccount,
    mapCostCenter: d.mapCostCenter,
    fxAverage: (c, p) => fxAvg.get(`${c}|${p}`)!,
    approvals: approvalsAsOf(cutoff),
  });
  // Published actuals: the reconciliation as it stood at the latest month-end close.
  const result = reconcileAsOf(d.sourceGl, d.portfolioGl, LAST_ACTUAL, reconOptions(LAST_ACTUAL));
  const usd = (lc: number, ccy: string, p: string) => Math.round(lc / fxAvg.get(`${ccy}|${p}`)!);

  // Phase 2: IGCS capitalization, asset roll-forward and showback.
  const tracking = timeTracking();
  const actualAssets = runAssets(result.allocated, d.hardware, tracking, d.fxAverage, d.fxClosing);

  // Milestone 1: forecast runs. Each run sees only what was known at its cutoff: GL lines posted up to the
  // cutoff, reconciled as of that close with the approvals given by then, the methods in effect, and drivers,
  // time tracking and FX rates up to the cutoff.
  const methods = methodsAsOf(LAST_ACTUAL);
  const runs = new Map<string, VersionResult>();
  const inputFor = (cutoff: Period, withMethods: Record<string, Method>): VersionInput => ({
    cutoff, sourceGl: d.sourceGl, drivers: d.drivers, hardware: d.hardware, tracking,
    allocated: cutoff === LAST_ACTUAL ? result.allocated : reconcileAsOf(d.sourceGl, d.portfolioGl, cutoff, reconOptions(cutoff)).allocated,
    fxAverage: d.fxAverage, fxClosing: d.fxClosing, methods: withMethods,
  });
  const run = (cutoff: Period, withMethods: Record<string, Method> = methodsAsOf(cutoff)): VersionResult => {
    const key = `${cutoff}|${JSON.stringify(withMethods)}`;
    let v = runs.get(key);
    if (!v) {
      v = forecastVersion(inputFor(cutoff, withMethods));
      runs.set(key, v);
    }
    return v;
  };
  // Locked versions: one per month-end close from June to November 2026.
  const versions = periodRange("2026-06", LAST_ACTUAL).map((cutoff) => ({ cutoff, ...run(cutoff) }));
  const latest = versions.at(-1)!;
  const locks = versions.map((v) => lockOf(versionId(v.cutoff), v.cutoff, v.lines));
  const lockedBefore = readLocks();

  // The version of record's asset run equals the actuals for closed months and adds planned IGCS
  // capitalization and amortization to the outlook. The build checks the first part.
  const assets = latest.assets;
  const assetMismatch = compareAssetRuns(actualAssets, assets);

  // Accuracy. (a) Pipeline backtest: today's forecast methods, every route, re-run at 12 past cutoffs.
  const origins = periodRange("2025-11", addMonths(LAST_ACTUAL, -1));
  const accuracyByOrigin = new Map(origins.map((c) => [c, compareToActuals(c, run(c, methods).lines, d.sourceGl, d.fxAverage, LAST_ACTUAL)]));
  // (c) Locked versions, as locked, against the actuals booked since.
  const versionAccuracy = versions.filter((v) => v.cutoff < LAST_ACTUAL).flatMap((v) => compareToActuals(v.cutoff, v.lines, d.sourceGl, d.fxAverage, LAST_ACTUAL));
  const pipeline = pipelineBacktest([...accuracyByOrigin.values()], methods);
  // (b) Method comparison: the statistical methods on entity-level series, same origins (24 months of history first).
  const bt = backtest(seriesForBacktest(d.sourceGl, LAST_ACTUAL, d.fxAverage));
  const keys = allocationKeys();
  const plCost = new Map<string, number>();
  const addCost = (portfolioId: string, period: string, v: number) => plCost.set(`${portfolioId}|${period}`, (plCost.get(`${portfolioId}|${period}`) ?? 0) + v);
  for (const a of result.allocated) addCost(a.portfolioId, a.period, a.finalUsd);
  for (const pl of assets.plPostings) if (pl.isActual) addCost(pl.portfolioId, pl.period, pl.amountUsd);
  const shown = showback(plCost, keys);

  // Dimensions
  writeCsv(out("dim_entity.csv"), ["entity", "name", "country", "region", "currency"],
    ENTITIES.map((e) => [e.id, e.name, e.country, e.region, e.currency]));
  writeCsv(out("dim_account.csv"), ["account", "name", "pl_group", "forecast_route", "capitalizable"],
    [...ACCOUNTS.map((a) => [a.code, a.name, a.group, a.forecastRoute, a.capitalizable]),
     ...ENGINE_ACCOUNTS.map((a) => [a.code, a.name, a.group, a.forecastRoute, a.capitalizable])]);
  writeCsv(out("dim_cost_center.csv"), ["cost_center", "entity", "it_function_code", "it_function"],
    ENTITIES.flatMap((e) => IT_FUNCTIONS.map((f) => [costCenterCode(e.id, f.code), e.id, f.code, f.name])));
  writeCsv(out("dim_portfolio.csv"), ["portfolio_id", "name", "type", "owner", "igcs_project", "active_from", "active_to", "available_for_use", "allocation_key", "note"],
    PORTFOLIOS.map((p) => [p.id, p.name, p.type, p.owner, p.igcs, p.activeFrom, p.activeTo ?? "", p.availableForUse ?? "", p.allocationKey, p.note]));
  writeCsv(out("dim_asset.csv"), ["asset_id", "asset_type", "entity", "currency", "portfolio_id", "cost_center", "dev_start", "available_for_use", "useful_life_months", "status"],
    assets.assets.map((a) => [a.assetId, a.assetType, a.entity, a.currency, a.portfolioId, a.costCenter, a.devStart, a.availableForUse, a.usefulLifeMonths, assetStatus(a, assets.rollforward)]));
  writeCsv(out("dim_business_unit.csv"), ["business_unit", "name"], BUSINESS_UNITS.map((b) => [b.id, b.name]));
  writeCsv(out("dim_period.csv"), ["period", "date", "year", "quarter", "month", "is_actual"],
    periodRange(FIRST_ACTUAL, OUTLOOK_END).map((p) => [p, `${p}-01`, yearOf(p), `Q${Math.ceil(monthOf(p) / 3)}`, monthOf(p), p <= LAST_ACTUAL]));
  writeCsv(out("map_account.csv"), ["portfolio_gl_account", "source_gl_account"], [...d.mapAccount.entries()]);
  writeCsv(out("map_cost_center.csv"), ["portfolio_gl_cost_center", "source_gl_cost_center"], [...d.mapCostCenter.entries()]);

  // Facts
  writeCsv(out("fact_gl_source.csv"), ["entity", "currency", "account", "cost_center", "period", "date", "amount_lc", "amount_usd"],
    d.sourceGl.map((s) => [s.entity, s.currency, s.account, s.costCenter, s.period, `${s.period}-01`, money(s.amountLc), money(usd(s.amountLc, s.currency, s.period))]));
  writeCsv(out("fact_gl_portfolio.csv"), ["entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "amount_lc"],
    d.portfolioGl.filter((s) => s.period <= LAST_ACTUAL).map((s) => [s.entity, s.currency, s.account, s.costCenter, s.portfolioId, s.period, `${s.period}-01`, money(s.amountLc)]));
  writeCsv(out("fact_allocated.csv"), ["entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "original_lc", "allocated_variance_lc", "final_lc", "final_usd", "rule", "status"],
    result.allocated.map((a) => [a.entity, a.currency, a.account, a.costCenter, a.portfolioId, a.period, `${a.period}-01`, money(a.originalLc), money(a.allocatedVarianceLc), money(a.finalLc), money(a.finalUsd), a.rule, a.status]));
  writeCsv(out("fact_recon_exceptions.csv"), ["entity", "account", "cost_center", "period", "date", "issue", "source_lc", "portfolio_lc", "variance_lc", "variance_usd", "status", "note"],
    result.exceptions.map((x) => [x.entity, x.account, x.costCenter, x.period, `${x.period}-01`, x.issue, money(x.sourceLc), money(x.portfolioLc), money(x.varianceLc), money(x.varianceUsd), x.status, x.note]));
  writeCsv(out("control_totals.csv"), ["entity", "period", "date", "source_usd", "allocated_usd", "difference_usd", "ties"],
    result.controls.map((c) => [c.entity, c.period, `${c.period}-01`, money(c.sourceUsd), money(c.allocatedUsd), money(c.differenceUsd), c.differenceUsd === 0]));
  writeCsv(out("fact_fx_rates.csv"), ["currency", "period", "date", "average_rate", "closing_rate", "budget_rate", "is_actual"],
    d.fx.filter((r) => r.period >= addMonths(FIRST_ACTUAL, 0)).map((r) => [r.currency, r.period, `${r.period}-01`, r.averageRate, r.closingRate, r.budgetRate, r.isActual]));
  writeCsv(out("fact_drivers.csv"), ["driver", "entity", "cost_center", "period", "date", "value"],
    d.drivers.map((r) => [r.driver, r.entity, r.costCenter, r.period, `${r.period}-01`, r.value]));
  writeCsv(out("fact_budget.csv"), ["entity", "account", "cost_center", "portfolio_id", "period", "date", "amount_usd"],
    d.budget.map((b) => [b.entity, b.account, b.costCenter, b.portfolioId, b.period, `${b.period}-01`, money(b.amountUsd)]));

  writeCsv(out("fact_time_tracking.csv"), ["portfolio_id", "entity", "period", "date", "dev_share"],
    tracking.map((t) => [t.portfolioId, t.entity, t.period, `${t.period}-01`, t.devShare]));
  writeCsv(out("fact_capitalization.csv"), ["entity", "currency", "portfolio_id", "asset_id", "account", "cost_center", "period", "date", "cost_lc", "capitalized_share", "capitalized_lc", "capitalized_usd", "is_actual"],
    assets.capitalization.filter((c) => c.period <= LAST_FORECAST).map((c) => [c.entity, c.currency, c.portfolioId, c.assetId, c.account, c.costCenter, c.period, `${c.period}-01`, money(c.costLc), Math.round(c.devShare * 1000) / 1000, money(c.capitalizedLc), money(c.capitalizedUsd), c.period <= LAST_ACTUAL]));
  writeCsv(out("fact_asset_rollforward.csv"), ["asset_id", "period", "date", "opening_lc", "additions_lc", "amortization_lc", "impairment_lc", "closing_lc", "opening_usd", "additions_usd", "amortization_usd", "impairment_usd", "fx_difference_usd", "closing_usd", "is_actual"],
    assets.rollforward.map((r) => [r.assetId, r.period, `${r.period}-01`, money(r.openingLc), money(r.additionsLc), money(r.amortizationLc), money(r.impairmentLc), money(r.closingLc), money(r.openingUsd), money(r.additionsUsd), money(r.amortizationUsd), money(r.impairmentUsd), money(r.fxDifferenceUsd), money(r.closingUsd), r.isActual]));
  writeCsv(out("fact_pl_postings.csv"), ["entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "amount_lc", "amount_usd", "is_actual"],
    assets.plPostings.map((pl) => [pl.entity, pl.currency, pl.account, pl.costCenter, pl.portfolioId, pl.period, `${pl.period}-01`, money(pl.amountLc), money(pl.amountUsd), pl.isActual]));
  writeCsv(out("fact_allocation_keys.csv"), ["business_unit", "allocation_key", "period", "date", "value"],
    keys.map((k) => [k.businessUnit, k.key, k.period, `${k.period}-01`, k.value]));
  writeCsv(out("fact_showback.csv"), ["portfolio_id", "business_unit", "period", "date", "allocation_key", "key_share", "amount_usd"],
    shown.map((x) => [x.portfolioId, x.businessUnit, x.period, `${x.period}-01`, x.allocationKey, x.keyShare, money(x.amountUsd)]));

  writeCsv(out("dim_forecast_version.csv"), ["version", "cutoff", "date", "status", "locked_by", "is_version_of_record", "lines", "sha256"],
    versions.map((v, i) => [versionId(v.cutoff), v.cutoff, `${v.cutoff}-01`, "Locked", "Finance Manager", v === latest, locks[i]!.lines, locks[i]!.sha256]));
  writeCsv(out("fact_forecast.csv"), ["version", "scenario", "entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "method", "amount_lc", "amount_usd"],
    versions.flatMap((v) => v.lines.map((f) => [f.version, f.scenario, f.entity, f.currency, f.account, f.costCenter, f.portfolioId, f.period, `${f.period}-01`, f.method, money(f.amountLc), money(f.amountUsd)])));

  // Locked versions against the actuals booked since: gross accounts, constant currency (cutoff rate).
  writeCsv(out("fact_version_accuracy.csv"), ["version", "cutoff", "entity", "account", "period", "date", "horizon", "forecast_lc", "actual_lc", "forecast_usd", "actual_usd"],
    versionAccuracy.map((r) => [r.version, r.cutoff, r.entity, r.account, r.period, `${r.period}-01`, r.horizon, money(r.forecastLc), money(r.actualLc), money(r.forecastUsd), money(r.actualUsd)]));

  // Backtest summary. basis "record": the forecast of record (whole pipeline); "comparison": statistical methods.
  const dollars = (x: number) => Math.round(x * 100) / 100;
  writeCsv(out("fact_forecast_accuracy.csv"), ["account", "method", "basis", "wape", "bias", "points", "abs_error_usd", "actual_usd", "rank", "is_selected"], [
    ...pipeline.byAccount.map((b) => [b.account, b.method, "record", round4(b.wape), round4(b.bias), b.points, dollars(b.absError / 100), dollars(b.actual / 100), "", true]),
    ...bt.map((b) => [b.account, b.method, "comparison", round4(b.wape), round4(b.bias), b.points, dollars(b.absError), dollars(b.actual), b.rank, methods[b.account] === b.method]),
  ]);

  // Confidence band of the total gross forecast of record, from the pipeline backtest's total errors.
  const horizonPeriods = periodRange(addMonths(LAST_ACTUAL, 1), LAST_FORECAST);
  const grossByPeriod = new Map<string, number>();
  for (const l of latest.lines) if (GROSS_ACCOUNTS.has(l.account)) grossByPeriod.set(l.period, (grossByPeriod.get(l.period) ?? 0) + l.amountUsd);
  const bandValue = (f: number, q: number | undefined) => (q === undefined || Number.isNaN(q) ? "" : money(Math.round(f * (1 + q))));
  writeCsv(out("fact_forecast_band.csv"), ["version", "period", "date", "horizon", "forecast_gross_usd", "p10_usd", "p90_usd", "backtest_points", "band_extended"],
    horizonPeriods.map((p, k) => {
      const f = grossByPeriod.get(p) ?? 0;
      return [versionId(LAST_ACTUAL), p, `${p}-01`, k + 1, money(f), bandValue(f, pipeline.total.p10ByHorizon[k]), bandValue(f, pipeline.total.p90ByHorizon[k]), pipeline.total.pointsByHorizon[k] ?? 0, pipeline.total.extendedByHorizon[k] ?? true];
    }));

  // Forecast workbench: per entity and account, the forecast of record (exactly the fact_forecast lines of the
  // version of record) next to the statistical alternatives. Bands: the pipeline backtest for the route of
  // record, each method's own backtest for the alternatives.
  const hist = historySeries(d.sourceGl, LAST_ACTUAL);
  const byEntityAccount = new Map<string, number[]>();
  for (const [k, y] of hist) {
    const [entity, account] = k.split("|") as [string, string];
    const acc = byEntityAccount.get(`${entity}|${account}`) ?? Array(y.length).fill(0);
    y.forEach((v, i) => (acc[i] += v));
    byEntityAccount.set(`${entity}|${account}`, acc);
  }
  const recordUsd = new Map<string, number>();
  for (const l of latest.lines) {
    if (!GROSS_ACCOUNTS.has(l.account)) continue;
    const k = `${l.entity}|${l.account}|${l.period}`;
    recordUsd.set(k, (recordUsd.get(k) ?? 0) + l.amountUsd);
  }
  const methodRows: (string | number | boolean)[][] = [];
  for (const [key, y] of [...byEntityAccount.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [entity, account] = key.split("|") as [string, string];
    const rate = d.fxAverage(ENTITIES.find((e) => e.id === entity)!.currency, LAST_ACTUAL);
    const selected = methods[account] ?? "run_rate";
    const recordBand = pipeline.byAccount.find((b) => b.account === account);
    horizonPeriods.forEach((p, k) => {
      const f = recordUsd.get(`${entity}|${account}|${p}`) ?? 0;
      methodRows.push([versionId(LAST_ACTUAL), entity, account, selected, p, `${p}-01`, money(f), bandValue(f, recordBand?.p10ByHorizon[k]), bandValue(f, recordBand?.p90ByHorizon[k]), true, "pipeline backtest"]);
    });
    for (const m of STAT_METHODS.filter((x) => x !== selected)) {
      const fc = statForecast(m, y, horizonPeriods.length);
      const b = bt.find((r) => r.account === account && r.method === m);
      horizonPeriods.forEach((p, k) => {
        const f = Math.round(fc[k]! / rate);
        methodRows.push([versionId(LAST_ACTUAL), entity, account, m, p, `${p}-01`, money(f), bandValue(f, b?.p10ByHorizon[k]), bandValue(f, b?.p90ByHorizon[k]), false, "method backtest"]);
      });
    }
  }
  writeCsv(out("fact_forecast_methods.csv"), ["version", "entity", "account", "method", "period", "date", "amount_usd", "p10_usd", "p90_usd", "is_selected", "band_source"], methodRows);

  // Milestone 2: scenarios on the version of record, and the risks and opportunities register.
  const recordInput = inputFor(LAST_ACTUAL, methods);
  const recordGross = forecastGross(recordInput);
  const baseScenario = runScenario(recordInput, recordGross, { id: "Base", name: "Base", description: "The forecast of record: the chosen methods, with no overlays.", drivers: [] });
  const scenarios = [baseScenario, ...DEMO_SCENARIOS.map((s) => runScenario(recordInput, recordGross, s))];
  writeCsv(out("dim_scenario.csv"), ["scenario", "name", "description", "drivers", "sort_order"],
    scenarios.map((s, i) => [s.scenario.id, s.scenario.name, s.scenario.description, s.scenario.drivers.map(describeDriver).join("; "), i]));
  writeCsv(out("fact_scenario.csv"), ["scenario", "version", "entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "amount_lc", "amount_usd"],
    scenarios.flatMap((s) => s.lines.map((l) => [s.scenario.id, l.version, l.entity, l.currency, l.account, l.costCenter, l.portfolioId, l.period, `${l.period}-01`, money(l.amountLc), money(l.amountUsd)])));
  writeCsv(out("fact_scenario_bridge.csv"), ["scenario", "step", "label", "year", "ebitda_effect_usd", "ebit_effect_usd"],
    scenarios.filter((s) => s.scenario.drivers.length > 0).flatMap((s) => s.bridge.flatMap((b) =>
      [...new Set([...Object.keys(b.ebitdaEffectUsd), ...Object.keys(b.ebitEffectUsd)].map(Number))].sort()
        .map((y) => [s.scenario.id, b.step, b.label, y, money(b.ebitdaEffectUsd[y] ?? 0), money(b.ebitEffectUsd[y] ?? 0)]))));

  const risks = parseRisks(readCsv(RISKS), LAST_ACTUAL);
  const riskByMonth = riskMonths(risks);
  writeCsv(out("log_risks_opportunities.csv"), ["item_id", "type", "title", "it_function", "entity", "period_from", "period_to", "date", "amount_usd", "probability", "expected_value_usd", "owner", "status", "note"],
    risks.map((r) => [r.itemId, r.type, r.title, r.itFunction, r.entity, r.periodFrom, r.periodTo, `${r.periodFrom}-01`, money(r.amountUsd), r.probability, money((r.type === "risk" ? 1 : -1) * Math.round(r.amountUsd * r.probability)), r.owner, r.status, r.note]));
  writeCsv(out("fact_risk_opportunity_months.csv"), ["item_id", "type", "it_function", "entity", "period", "date", "amount_usd", "expected_usd"],
    riskByMonth.map((m) => [m.itemId, m.type, m.itFunction, m.entity, m.period, `${m.period}-01`, money(m.amountUsd), money(m.expectedUsd)]));
  const range27 = outlookRange(riskByMonth, 2027);

  return { d, result, assets, shown, plCost, versions, bt, pipeline, locks, lockedBefore, assetMismatch, versionAccuracy, methodRows, methods, scenarios, range27, recordInput, recordGross };
}

/** Differences between two asset runs in the closed months (capitalization and roll-forward), as messages. */
function compareAssetRuns(actual: ReturnType<typeof runAssets>, record: ReturnType<typeof runAssets>): string[] {
  const issues: string[] = [];
  const capKey = (c: { assetId: string; account: string; costCenter: string; period: string }) => `${c.assetId}|${c.account}|${c.costCenter}|${c.period}`;
  const capRecord = new Map<string, number>();
  for (const c of record.capitalization) if (c.period <= LAST_ACTUAL) capRecord.set(capKey(c), (capRecord.get(capKey(c)) ?? 0) + c.capitalizedLc);
  const capActual = new Map<string, number>();
  for (const c of actual.capitalization) if (c.period <= LAST_ACTUAL) capActual.set(capKey(c), (capActual.get(capKey(c)) ?? 0) + c.capitalizedLc);
  for (const k of new Set([...capRecord.keys(), ...capActual.keys()])) {
    if ((capRecord.get(k) ?? 0) !== (capActual.get(k) ?? 0)) issues.push(`capitalization ${k}`);
  }
  const rf = new Map(record.rollforward.map((r) => [`${r.assetId}|${r.period}`, r.closingLc]));
  for (const r of actual.rollforward) {
    if (r.period <= LAST_ACTUAL && rf.get(`${r.assetId}|${r.period}`) !== r.closingLc) issues.push(`roll-forward ${r.assetId} ${r.period}`);
  }
  return issues;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const built = build();
  const { d, result, assets, shown, plCost, versions, bt, pipeline, locks, lockedBefore, assetMismatch } = built;
  const fail = (msg: string) => { console.error(msg); process.exit(1); };
  const broken = result.controls.filter((c) => c.differenceUsd !== 0);
  const byIssue = new Map<string, number>();
  for (const x of result.exceptions) byIssue.set(`${x.issue} (${x.status})`, (byIssue.get(`${x.issue} (${x.status})`) ?? 0) + 1);
  const totalUsd = sum(result.allocated.map((a) => a.finalUsd)) / 100;
  const M = (cents: number) => `${(cents / 1e8).toFixed(1)}M USD`;
  console.log(`${COMPANY}: ${d.sourceGl.length} source lines, ${d.portfolioGl.length} portfolio lines, ${result.allocated.length} allocated lines, ${d.budget.length} budget lines`);
  console.log(`Total IT cost ${FIRST_ACTUAL}..${LAST_ACTUAL}: ${totalUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })} USD`);
  console.log("Exceptions:", Object.fromEntries([...byIssue.entries()].sort()));
  if (broken.length > 0) fail(`Control check FAILED for ${broken.length} entity-months`);
  console.log(`Control check passed: ${result.controls.length} entity-months tie to the cent.`);
  if (assetMismatch.length > 0) fail(`Version of record does not match the actual asset run: ${assetMismatch.slice(0, 5).join("; ")}`);
  console.log("Asset check passed: the version of record equals the actual asset run in every closed month.");
  for (const y of ["2024", "2025", "2026", "2027"]) {
    const inYear = <T extends { period: string }>(xs: readonly T[]) => xs.filter((x) => x.period.startsWith(y));
    const capA = sum(inYear(assets.capitalization).filter((c) => c.period <= LAST_ACTUAL).map((c) => c.capitalizedUsd));
    const capP = sum(inYear(assets.capitalization).filter((c) => c.period > LAST_ACTUAL).map((c) => c.capitalizedUsd));
    const amort = sum(inYear(assets.plPostings).filter((p) => p.account !== "6900").map((p) => p.amountUsd));
    console.log(`${y}: IGCS capitalized ${M(capA)} actual + ${M(capP)} planned; amortization and impairment ${M(amort)}`);
  }
  const showTotal = sum(shown.map((x) => x.amountUsd));
  const plTotal = sum([...plCost.values()]);
  if (showTotal !== plTotal) fail(`Showback ${showTotal} does not tie to P&L cost ${plTotal}`);
  console.log(`Showback ties to P&L IT cost: ${(plTotal / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })} USD across ${BUSINESS_UNITS.length} business units.`);

  const changed = brokenLocks(locks, lockedBefore);
  if (changed.length > 0) fail(`Locked versions changed: ${changed.join(", ")}. A locked version must not change: find the input that changed (a dated config row must apply from a later close). Re-lock with npm run lock:versions only to correct an error, and give the reason in the commit message.`);
  const unlocked = locks.filter((l) => !lockedBefore.has(l.version)).map((l) => l.version);
  console.log(`Lock check passed${unlocked.length ? ` (not locked yet: ${unlocked.join(", ")})` : ""}.`);

  const budget27 = sum(d.budget.filter((b) => b.period.startsWith("2027")).map((b) => b.amountUsd));
  for (const v of versions) {
    const fy27 = sum(v.lines.filter((l) => l.period.startsWith("2027") && GROSS_ACCOUNTS.has(l.account)).map((l) => l.amountUsd));
    console.log(`${versionId(v.cutoff)}: ${v.lines.length} lines, FY2027 gross forecast ${M(fy27)} vs budget ${M(budget27)} (${((fy27 / budget27 - 1) * 100).toFixed(1)}%)`);
  }
  console.log("Forecast of record, pipeline backtest:", Object.fromEntries(pipeline.byAccount.map((b) => [b.account, `${b.method} WAPE ${(b.wape * 100).toFixed(1)}% bias ${(b.bias * 100).toFixed(1)}%`])));
  console.log("Total band by horizon (P10..P90 %):", pipeline.total.p10ByHorizon.map((q, k) => `h${k + 1} ${(q * 100).toFixed(1)}..${(pipeline.total.p90ByHorizon[k]! * 100).toFixed(1)}${pipeline.total.extendedByHorizon[k] ? "*" : ""}`).join(", "));
  const { scenarios, range27 } = built;
  const base27 = costByYear(scenarios[0]!.lines);
  if (sum(scenarios[0]!.lines.map((l) => l.amountUsd)) !== sum(versions.at(-1)!.lines.map((l) => l.amountUsd))) fail("Base scenario does not equal the forecast of record");
  for (const s of scenarios.slice(1)) {
    const total = s.bridge.find((b) => b.step === 0)!;
    const steps = sum(s.bridge.filter((b) => b.step > 0).map((b) => b.ebitdaEffectUsd[2027] ?? 0));
    if (steps !== (total.ebitdaEffectUsd[2027] ?? 0)) fail(`${s.scenario.name}: bridge steps do not add up to the total`);
    console.log(`Scenario ${s.scenario.name}: FY2027 EBITDA effect ${M(total.ebitdaEffectUsd[2027] ?? 0)}, EBIT effect ${M(total.ebitEffectUsd[2027] ?? 0)} (base IT cost in EBITDA ${M(base27.ebitda[2027] ?? 0)})`);
  }
  console.log(`Risks and opportunities FY2027: risks ${M(range27.risksUsd)}, opportunities ${M(range27.opportunitiesUsd)}, net expected ${M(range27.netExpectedUsd)}`);
  console.log("Method comparison, rank 1:", Object.fromEntries(bt.filter((b) => b.rank === 1).map((b) => [b.account, `${b.method} WAPE ${(b.wape * 100).toFixed(1)}%`])));
}
