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
  ACCOUNTS, COMPANY, ENTITIES, FIRST_ACTUAL, IT_FUNCTIONS, LAST_ACTUAL, LAST_FORECAST, PORTFOLIOS, costCenterCode,
} from "../src/engine/masterdata";

const DATA = join(import.meta.dirname, "..", "data");
const APPROVALS = join(import.meta.dirname, "..", "config", "approved_reviews.csv");
const out = (f: string) => join(DATA, f);
const money = formatCents;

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

  // Dimensions
  writeCsv(out("dim_entity.csv"), ["entity", "name", "country", "region", "currency"],
    ENTITIES.map((e) => [e.id, e.name, e.country, e.region, e.currency]));
  writeCsv(out("dim_account.csv"), ["account", "name", "pl_group", "forecast_route", "capitalizable"],
    ACCOUNTS.map((a) => [a.code, a.name, a.group, a.forecastRoute, a.capitalizable]));
  writeCsv(out("dim_cost_center.csv"), ["cost_center", "entity", "it_function_code", "it_function"],
    ENTITIES.flatMap((e) => IT_FUNCTIONS.map((f) => [costCenterCode(e.id, f.code), e.id, f.code, f.name])));
  writeCsv(out("dim_portfolio.csv"), ["portfolio_id", "name", "type", "owner", "igcs_project", "active_from", "active_to", "available_for_use", "allocation_key", "note"],
    PORTFOLIOS.map((p) => [p.id, p.name, p.type, p.owner, p.igcs, p.activeFrom, p.activeTo ?? "", p.availableForUse ?? "", p.allocationKey, p.note]));
  writeCsv(out("dim_period.csv"), ["period", "date", "year", "quarter", "month", "is_actual"],
    periodRange(FIRST_ACTUAL, LAST_FORECAST).map((p) => [p, `${p}-01`, yearOf(p), `Q${Math.ceil(monthOf(p) / 3)}`, monthOf(p), p <= LAST_ACTUAL]));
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

  return { d, result };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { d, result } = build();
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
}
