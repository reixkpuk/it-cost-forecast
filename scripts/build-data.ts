/**
 * Builds every star-schema CSV in /data from the generated data.
 * GitHub Actions runs this on each push; Power BI and the web app read the resulting files.
 */
import { join } from "node:path";
import { formatCents, sum } from "../src/engine/money";
import { addMonths, monthOf, periodRange, yearOf } from "../src/engine/period";
import { generate } from "../src/engine/generate";
import { keyOf, reconcile } from "../src/engine/reconcile";
import { readCsv, writeCsv } from "../src/engine/csv";
import {
  ACCOUNTS, BUSINESS_UNITS, COMPANY, ENGINE_ACCOUNTS, ENTITIES, FIRST_ACTUAL, IT_FUNCTIONS, LAST_ACTUAL, LAST_FORECAST, PORTFOLIOS, costCenterCode,
} from "../src/engine/masterdata";
import { OUTLOOK_END, assetStatus, runAssets, timeTracking } from "../src/engine/assets";
import { allocationKeys, showback } from "../src/engine/showback";
import { backtest, forecastVersion, seriesForBacktest, statForecast, versionId, STAT_METHODS, type Method } from "../src/engine/forecast";

const DATA = join(import.meta.dirname, "..", "data");
const APPROVALS = join(import.meta.dirname, "..", "config", "approved_reviews.csv");
const METHODS = join(import.meta.dirname, "..", "config", "forecast_methods.csv");
const out = (f: string) => join(DATA, f);
const money = formatCents;
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function build() {
  const d = generate();
  const fxAvg = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  const approvals = new Set(readCsv(APPROVALS).map((r) => keyOf({ entity: r.entity!, account: r.account!, costCenter: r.cost_center!, period: r.period! })));
  const result = reconcile(d.sourceGl, d.portfolioGl, {
    mapAccount: d.mapAccount,
    mapCostCenter: d.mapCostCenter,
    fxAverage: (c, p) => fxAvg.get(`${c}|${p}`)!,
    approvals,
  });
  const usd = (lc: number, ccy: string, p: string) => Math.round(lc / fxAvg.get(`${ccy}|${p}`)!);

  // Phase 2: IGCS capitalization, asset roll-forward and showback.
  const tracking = timeTracking();
  const actualAssets = runAssets(result.allocated, d.hardware, tracking, d.fxAverage, d.fxClosing);

  // Milestone 1: forecast versions, locked at each month-end close from June to November 2026.
  const methods = Object.fromEntries(readCsv(METHODS).map((r) => [r.account!, r.method as Method]));
  const cutoffs = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", LAST_ACTUAL];
  const versions = cutoffs.map((cutoff) => ({
    cutoff,
    ...forecastVersion({
      cutoff, sourceGl: d.sourceGl, allocated: result.allocated.filter((a) => a.period <= cutoff), drivers: d.drivers,
      hardware: d.hardware, tracking, fxAverage: d.fxAverage, fxClosing: d.fxClosing, methods,
    }),
  }));
  const latest = versions.at(-1)!;
  // The latest version's asset run equals the actuals for past months and adds planned IGCS additions to the outlook.
  const assets = { ...actualAssets, rollforward: latest.assets.rollforward, plPostings: latest.assets.plPostings };
  const bt = backtest(seriesForBacktest(d.sourceGl, LAST_ACTUAL));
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
    d.portfolioGl.map((s) => [s.entity, s.currency, s.account, s.costCenter, s.portfolioId, s.period, `${s.period}-01`, money(s.amountLc)]));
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
  writeCsv(out("fact_capitalization.csv"), ["entity", "currency", "portfolio_id", "asset_id", "account", "cost_center", "period", "date", "cost_lc", "capitalized_share", "capitalized_lc", "capitalized_usd"],
    assets.capitalization.map((c) => [c.entity, c.currency, c.portfolioId, c.assetId, c.account, c.costCenter, c.period, `${c.period}-01`, money(c.costLc), Math.round(c.devShare * 1000) / 1000, money(c.capitalizedLc), money(c.capitalizedUsd)]));
  writeCsv(out("fact_asset_rollforward.csv"), ["asset_id", "period", "date", "opening_lc", "additions_lc", "amortization_lc", "impairment_lc", "closing_lc", "opening_usd", "additions_usd", "amortization_usd", "impairment_usd", "fx_difference_usd", "closing_usd", "is_actual"],
    assets.rollforward.map((r) => [r.assetId, r.period, `${r.period}-01`, money(r.openingLc), money(r.additionsLc), money(r.amortizationLc), money(r.impairmentLc), money(r.closingLc), money(r.openingUsd), money(r.additionsUsd), money(r.amortizationUsd), money(r.impairmentUsd), money(r.fxDifferenceUsd), money(r.closingUsd), r.isActual]));
  writeCsv(out("fact_pl_postings.csv"), ["entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "amount_lc", "amount_usd", "is_actual"],
    assets.plPostings.map((pl) => [pl.entity, pl.currency, pl.account, pl.costCenter, pl.portfolioId, pl.period, `${pl.period}-01`, money(pl.amountLc), money(pl.amountUsd), pl.isActual]));
  writeCsv(out("fact_allocation_keys.csv"), ["business_unit", "allocation_key", "period", "date", "value"],
    keys.map((k) => [k.businessUnit, k.key, k.period, `${k.period}-01`, k.value]));
  writeCsv(out("fact_showback.csv"), ["portfolio_id", "business_unit", "period", "date", "allocation_key", "key_share", "amount_usd"],
    shown.map((x) => [x.portfolioId, x.businessUnit, x.period, `${x.period}-01`, x.allocationKey, x.keyShare, money(x.amountUsd)]));

  writeCsv(out("dim_forecast_version.csv"), ["version", "cutoff", "status", "locked_by", "is_version_of_record"],
    versions.map((v) => [versionId(v.cutoff), v.cutoff, "Locked", "Finance Manager", v === latest]));
  writeCsv(out("fact_forecast.csv"), ["version", "scenario", "entity", "currency", "account", "cost_center", "portfolio_id", "period", "date", "method", "amount_lc", "amount_usd"],
    versions.flatMap((v) => v.lines.map((f) => [f.version, f.scenario, f.entity, f.currency, f.account, f.costCenter, f.portfolioId, f.period, `${f.period}-01`, f.method, money(f.amountLc), money(f.amountUsd)])));
  writeCsv(out("fact_forecast_accuracy.csv"), ["account", "method", "wape", "bias", "points", "rank", "is_selected"],
    bt.map((b) => [b.account, b.method, round4(b.wape), round4(b.bias), b.points, b.rank, methods[b.account] === b.method]));

  // Method comparison for the forecast workbench: every statistical method next to the route of record,
  // per entity and account, for the latest version, with a P10-P90 band from backtest errors.
  const horizonPeriods = periodRange(addMonths(LAST_ACTUAL, 1), LAST_FORECAST);
  const series = seriesForBacktest(d.sourceGl, LAST_ACTUAL);
  const methodRows: (string | number | boolean)[][] = [];
  for (const [account, list] of series) {
    const btRows = bt.filter((b) => b.account === account);
    const best = btRows.find((b) => b.rank === 1)!;
    const byEntity = new Map<string, number[]>();
    for (const s of d.sourceGl) {
      if (s.account !== account || s.period > LAST_ACTUAL) continue;
      const arr = byEntity.get(s.entity) ?? Array(periodRange(FIRST_ACTUAL, LAST_ACTUAL).length).fill(0);
      arr[periodRange(FIRST_ACTUAL, LAST_ACTUAL).indexOf(s.period)] += s.amountLc;
      byEntity.set(s.entity, arr);
    }
    for (const [entity, y] of byEntity) {
      const ccy = ENTITIES.find((e) => e.id === entity)!.currency;
      const rate = d.fxAverage(ccy, LAST_ACTUAL);
      const selected = methods[account] ?? "run_rate";
      for (const m of STAT_METHODS) {
        const fc = statForecast(m, y, horizonPeriods.length);
        const b = btRows.find((r) => r.method === m)!;
        horizonPeriods.forEach((p, k) => {
          const f = Math.round(fc[k]! / rate);
          methodRows.push([versionId(LAST_ACTUAL), entity, account, m, p, `${p}-01`, money(f), money(Math.round(f * (1 + b.p10ByHorizon[k]!))), money(Math.round(f * (1 + b.p90ByHorizon[k]!))), m === selected]);
        });
      }
      if (selected === "driver" || selected === "schedule") {
        const band = selected === "driver" ? best : undefined;
        horizonPeriods.forEach((p, k) => {
          const f = sum(latest.lines.filter((l) => l.entity === entity && l.account === account && l.period === p).map((l) => l.amountUsd));
          const lo = band ? Math.round(f * (1 + band.p10ByHorizon[k]!)) : f;
          const hi = band ? Math.round(f * (1 + band.p90ByHorizon[k]!)) : f;
          methodRows.push([versionId(LAST_ACTUAL), entity, account, selected, p, `${p}-01`, money(f), money(lo), money(hi), true]);
        });
      }
    }
  }
  writeCsv(out("fact_forecast_methods.csv"), ["version", "entity", "account", "method", "period", "date", "amount_usd", "p10_usd", "p90_usd", "is_selected"], methodRows);

  return { d, result, assets, shown, plCost, versions, bt };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { d, result, assets, shown, plCost, versions, bt } = build();
  const broken = result.controls.filter((c) => c.differenceUsd !== 0);
  const byIssue = new Map<string, number>();
  for (const x of result.exceptions) byIssue.set(`${x.issue} (${x.status})`, (byIssue.get(`${x.issue} (${x.status})`) ?? 0) + 1);
  const totalUsd = sum(result.allocated.map((a) => a.finalUsd)) / 100;
  console.log(`${COMPANY}: ${d.sourceGl.length} source lines, ${d.portfolioGl.length} portfolio lines, ${result.allocated.length} allocated lines, ${d.budget.length} budget lines`);
  console.log(`Total IT cost ${FIRST_ACTUAL}..${LAST_ACTUAL}: ${totalUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })} USD`);
  console.log("Exceptions:", Object.fromEntries([...byIssue.entries()].sort()));
  if (broken.length > 0) {
    console.error(`Control check FAILED for ${broken.length} entity-months`);
    process.exit(1);
  }
  console.log(`Control check passed: ${result.controls.length} entity-months tie to the cent.`);
  const yr = (y: string, f: (p: string) => boolean = () => true) => (xs: { period: string; v: number }[]) => sum(xs.filter((x) => x.period.startsWith(y) && f(x.period)).map((x) => x.v)) / 100;
  for (const y of ["2024", "2025", "2026"]) {
    const cap = yr(y)(assets.capitalization.map((c) => ({ period: c.period, v: c.capitalizedUsd })));
    const amort = yr(y)(assets.plPostings.filter((p) => p.account !== "6900").map((p) => ({ period: p.period, v: p.amountUsd })));
    console.log(`${y}: IGCS capitalized ${Math.round(cap).toLocaleString("en-US")} USD, amortization and impairment ${Math.round(amort).toLocaleString("en-US")} USD`);
  }
  const showTotal = sum(shown.map((x) => x.amountUsd));
  const plTotal = sum([...plCost.values()]);
  if (showTotal !== plTotal) { console.error(`Showback ${showTotal} does not tie to P&L cost ${plTotal}`); process.exit(1); }
  for (const v of versions) {
    const fy27 = sum(v.lines.filter((l) => l.period.startsWith("2027")).map((l) => l.amountUsd)) / 100;
    console.log(`${versionId(v.cutoff)}: ${v.lines.length} lines, FY2027 forecast ${Math.round(fy27).toLocaleString("en-US")} USD`);
  }
  console.log("Backtest rank 1 by account:", Object.fromEntries(bt.filter((b) => b.rank === 1).map((b) => [b.account, `${b.method} WAPE ${(b.wape * 100).toFixed(1)}%`])));
  console.log(`Showback ties to P&L IT cost: ${(plTotal / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })} USD across ${BUSINESS_UNITS.length} business units.`);
}
