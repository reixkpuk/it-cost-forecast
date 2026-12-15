/**
 * The executive pages' figures, computed once from the model of record (src/engine/executive.ts holds the logic;
 * a test ties these figures to the published CSVs).
 */
import bandCsv from "../../data/fact_forecast_band.csv?raw";
import { parseCsv } from "../../src/engine/csvparse";
import { LAST_ACTUAL } from "../../src/engine/masterdata";
import { DEMO_SCENARIOS } from "../../src/engine/scenarios";
import { outlookRange } from "../../src/engine/risks";
import { versionId } from "../../src/engine/forecast";
import {
  amortizationOutlook, commentaryDrafts, varianceBy, grossForecastInYear, headline, itKpis, outlookRows,
  type AmortizationYear, type BandMonth, type CommentaryDraft, type Headline, type Kpi, type OutlookRow,
} from "../../src/engine/executive";
import { evaluate, getModel } from "./model";
import { explainFacts, type Fact } from "../../src/engine/explain";
import { monthLabel } from "./format";

/** Years the executive pages offer: the current year (actuals + forecast) and the next (forecast only). */
export const EXEC_YEARS = [2026, 2027] as const;
export type ExecYear = (typeof EXEC_YEARS)[number];
export const KPI_YEARS = [2024, 2025, 2026, 2027] as const;
export const AMORTIZATION_YEARS = [2024, 2025, 2026, 2027, 2028, 2029] as const;
export const RECORD_VERSION = versionId(LAST_ACTUAL);

const cents = (v: string | undefined) => (v === undefined || v === "" ? null : Math.round(Number(v) * 100));

/** The published P10-P90 band of the forecast of record (data/fact_forecast_band.csv). */
export const bandMonths = (): BandMonth[] =>
  parseCsv(bandCsv).filter((r) => r.version === RECORD_VERSION).map((r) => ({
    period: r.period!, forecastUsd: cents(r.forecast_gross_usd)!, p10Usd: cents(r.p10_usd), p90Usd: cents(r.p90_usd),
  }));

let rowsCache: OutlookRow[] | undefined;
/** Gross IT cost: reconciled actuals to the close, then the forecast of record. */
export const execRows = (): OutlookRow[] => {
  const m = getModel();
  return (rowsCache ??= outlookRows(m.reconciliation.allocated, m.base.lines, LAST_ACTUAL));
};

const headlines = new Map<number, Headline>();
export function execHeadline(year: number): Headline {
  let h = headlines.get(year);
  if (!h) {
    const m = getModel();
    const savings = evaluate(DEMO_SCENARIOS.find((s) => s.id === "Savings")!);
    h = headline({
      rows: execRows(), budget: m.data.budget, year, cutoff: LAST_ACTUAL, band: bandMonths(),
      leversGross: grossForecastInYear(savings.lines, year) - grossForecastInYear(m.base.lines, year),
      netExpectedRo: outlookRange(m.riskMonths, year).netExpectedUsd,
    });
    headlines.set(year, h);
  }
  return h;
}

const drafts = new Map<number, CommentaryDraft[]>();
export const execCommentary = (year: number): CommentaryDraft[] => {
  let d = drafts.get(year);
  if (!d) {
    const m = getModel();
    d = commentaryDrafts(execRows(), m.data.budget, year, LAST_ACTUAL, m.methods);
    drafts.set(year, d);
  }
  return d;
};

let kpiCache: Kpi[] | undefined;
export const execKpis = (): Kpi[] => {
  const m = getModel();
  return (kpiCache ??= itKpis({ rows: execRows(), drivers: m.data.drivers, cutoff: LAST_ACTUAL, plPostings: m.base.assets.plPostings, years: KPI_YEARS }));
};

export const execAmortization = (): AmortizationYear[] => amortizationOutlook(getModel().base.assets.plPostings, LAST_ACTUAL, AMORTIZATION_YEARS);

const factsCache = new Map<number, Fact[]>();
/** The facts "Explain this forecast" may use for a year (src/engine/explain.ts). */
export function execFacts(year: number): Fact[] {
  let f = factsCache.get(year);
  if (!f) {
    const m = getModel();
    f = explainFacts({
      year, cutoffLabel: monthLabel(LAST_ACTUAL), version: RECORD_VERSION, headline: execHeadline(year),
      byAccount: varianceBy(execRows(), m.data.budget, year, "account"),
      byFunction: varianceBy(execRows(), m.data.budget, year, "itFunction"),
      methods: m.methods,
    });
    factsCache.set(year, f);
  }
  return f;
}
