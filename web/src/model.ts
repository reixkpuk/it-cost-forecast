/**
 * The web app's model: the same engine and the same FP&A configuration files as the data build, so every
 * number on screen equals the published CSVs (a test checks the Base scenario line by line).
 */
import approvalsCsv from "../../config/approved_reviews.csv?raw";
import methodsCsv from "../../config/forecast_methods.csv?raw";
import risksCsv from "../../config/risks_opportunities.csv?raw";
import { loadModel, type Model } from "../../src/engine/model";
import { BELOW_EBITDA, costByYear, runScenario, type Scenario, type ScenarioResult } from "../../src/engine/scenarios";
import { GROSS_ACCOUNTS, type ForecastLine } from "../../src/engine/forecast";
import { LAST_ACTUAL } from "../../src/engine/masterdata";
import { addMonths, yearOf, type Period } from "../../src/engine/period";
import type { Cents } from "../../src/engine/money";

let cached: Model | undefined;
export const getModel = (): Model => (cached ??= loadModel({ approvalsCsv, methodsCsv, risksCsv }));

const results = new Map<string, ScenarioResult>();
/** Runs a scenario (cached by its drivers). Throws if a driver is invalid: validate first. */
export function evaluate(scenario: Scenario): ScenarioResult {
  const m = getModel();
  if (scenario.drivers.length === 0) return { ...m.base, scenario };
  const key = JSON.stringify(scenario.drivers);
  let r = results.get(key);
  if (!r) {
    r = runScenario(m.input, m.gross, scenario);
    results.set(key, r);
    if (results.size > 40) results.delete(results.keys().next().value!);
  }
  return { ...r, scenario };
}

export const FORECAST_YEAR = 2027;
/** First month shown on trend charts: twelve months of actuals before the forecast. */
export const TREND_FROM: Period = addMonths(LAST_ACTUAL, -11);

/** IT cost charged to EBITDA by month (forecast lines). */
export function ebitdaByMonth(lines: readonly ForecastLine[]): Map<Period, Cents> {
  const out = new Map<Period, Cents>();
  for (const l of lines) if (!BELOW_EBITDA.has(l.account)) out.set(l.period, (out.get(l.period) ?? 0) + l.amountUsd);
  return out;
}

let actualCache: Map<Period, Cents> | undefined;
/** Actual IT cost charged to EBITDA by month: the source GL in USD (without depreciation) less capitalized own work. */
export function actualEbitdaByMonth(): Map<Period, Cents> {
  if (actualCache) return actualCache;
  const m = getModel();
  const out = new Map<Period, Cents>();
  for (const l of m.data.sourceGl) {
    if (l.period < TREND_FROM || l.period > LAST_ACTUAL || BELOW_EBITDA.has(l.account)) continue;
    out.set(l.period, (out.get(l.period) ?? 0) + Math.round(l.amountLc / m.data.fxAverage(l.currency, l.period)));
  }
  for (const p of m.base.assets.plPostings) {
    if (p.account !== "6900" || p.period < TREND_FROM || p.period > LAST_ACTUAL) continue;
    out.set(p.period, (out.get(p.period) ?? 0) + p.amountUsd);
  }
  return (actualCache = out);
}

export const grossInYear = (lines: readonly ForecastLine[], year: number): Cents =>
  lines.reduce((s, l) => (yearOf(l.period) === year && GROSS_ACCOUNTS.has(l.account) ? s + l.amountUsd : s), 0);

export const budgetInYear = (year: number): Cents =>
  getModel().data.budget.reduce((s, b) => (yearOf(b.period) === year ? s + b.amountUsd : s), 0);

export interface YearFigures {
  ebitdaCost: Cents;
  ebitCost: Cents;
  gross: Cents;
}

export function yearFigures(r: ScenarioResult, year: number): YearFigures {
  const c = costByYear(r.lines, r);
  return { ebitdaCost: c.ebitda[year] ?? 0, ebitCost: c.ebit[year] ?? 0, gross: grossInYear(r.lines, year) };
}

/** Sum of lines by account for one year. */
export function byAccount(lines: readonly ForecastLine[], year: number): Map<string, Cents> {
  const out = new Map<string, Cents>();
  for (const l of lines) if (yearOf(l.period) === year) out.set(l.account, (out.get(l.account) ?? 0) + l.amountUsd);
  return out;
}

/** Reconciliation trust stamp: entity-months whose allocated total ties to the source GL to the cent. */
export function reconciliationTies(): { tie: number; total: number } {
  const c = getModel().reconciliation.controls;
  return { tie: c.filter((x) => x.differenceUsd === 0).length, total: c.length };
}
