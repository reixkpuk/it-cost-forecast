/**
 * The executive layer: the full-year outlook against budget and prior year, the drill-down from total to GL
 * lines, material variances with drafted commentary, the gap closure, IT KPIs and the IGCS amortization outlook.
 *
 * Basis: gross IT cost (accounts 6100-6800), the basis of the budget. The outlook of a year is its reconciled
 * actuals up to the cutoff (fact_allocated) plus the forecast of record after it (fact_forecast, gross accounts).
 * These are the same definitions as the Power BI measures Outlook Gross USD, Outlook vs Budget USD and
 * Remaining Gap USD, so the web app and the report show the same numbers.
 *
 * Pure TypeScript, no Node APIs: the browser and the tests run the same code.
 */
import { ACCOUNTS, IT_FUNCTIONS, PORTFOLIOS } from "./masterdata";
import { ASSUMPTIONS, GROSS_ACCOUNTS, olsSlope, type ForecastLine, type Method } from "./forecast";
import type { PlPosting } from "./assets";
import type { BudgetLine, DriverRow } from "./generate";
import type { AllocatedLine } from "./types";
import { addMonths, periodRange, yearOf, type Period } from "./period";
import type { Cents } from "./money";

// ---------------------------------------------------------------------------------------------
// Outlook rows: one table for actuals and forecast, so every level of the drill-down adds up
// ---------------------------------------------------------------------------------------------

export interface OutlookRow {
  period: Period;
  isActual: boolean;
  entity: string;
  account: string;
  costCenter: string;
  itFunction: string;
  portfolioId: string;
  amountUsd: Cents;
}

export const itFunctionOf = (costCenter: string) => costCenter.slice(costCenter.indexOf("-") + 1);

/**
 * Gross IT cost by month: reconciled actuals up to the cutoff, then the forecast's gross lines after it.
 * Forecast lines at or before the cutoff (there are none in a version) are ignored, so nothing is counted twice.
 */
export function outlookRows(allocated: readonly AllocatedLine[], forecast: readonly ForecastLine[], cutoff: Period): OutlookRow[] {
  const out: OutlookRow[] = [];
  for (const a of allocated) {
    if (a.period > cutoff || !GROSS_ACCOUNTS.has(a.account) || a.finalUsd === 0) continue;
    out.push({ period: a.period, isActual: true, entity: a.entity, account: a.account, costCenter: a.costCenter, itFunction: itFunctionOf(a.costCenter), portfolioId: a.portfolioId, amountUsd: a.finalUsd });
  }
  for (const f of forecast) {
    if (f.period <= cutoff || !GROSS_ACCOUNTS.has(f.account)) continue;
    out.push({ period: f.period, isActual: false, entity: f.entity, account: f.account, costCenter: f.costCenter, itFunction: itFunctionOf(f.costCenter), portfolioId: f.portfolioId, amountUsd: f.amountUsd });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Materiality and variance tables
// ---------------------------------------------------------------------------------------------

/** Variances above 5% and above 250,000 USD need commentary (spec: "Materiality"). */
export const MATERIALITY = { share: 0.05, usd: 25_000_000 as Cents };

/** Material if above both thresholds. Without a budget, the amount alone decides. */
export function isMaterial(variance: Cents, budget: Cents): boolean {
  if (Math.abs(variance) <= MATERIALITY.usd) return false;
  return budget === 0 || Math.abs(variance / budget) > MATERIALITY.share;
}

export type Level = "itFunction" | "portfolioId" | "account";
export const LEVELS: readonly Level[] = ["itFunction", "portfolioId", "account"];
export type DrillFilter = Partial<Record<Level, string>>;

export const LEVEL_NAMES: Record<Level, string> = { itFunction: "IT function", portfolioId: "Portfolio", account: "Account" };

export function labelOf(level: Level, key: string): string {
  if (level === "itFunction") return IT_FUNCTIONS.find((f) => f.code === key)?.name ?? key;
  if (level === "portfolioId") return PORTFOLIOS.find((p) => p.id === key)?.name ?? key;
  const a = ACCOUNTS.find((x) => x.code === key);
  return a ? `${a.code} ${a.name}` : key;
}

export interface VarianceRow {
  key: string;
  label: string;
  actual: Cents;
  forecast: Cents;
  outlook: Cents;
  budget: Cents;
  /** Outlook less budget: positive = overspend. */
  variance: Cents;
  /** Variance as a share of budget; null without a budget. */
  variancePct: number | null;
  material: boolean;
}

const budgetKeyOf = (b: BudgetLine, level: Level) =>
  level === "itFunction" ? itFunctionOf(b.costCenter) : level === "portfolioId" ? b.portfolioId : b.account;
const rowKeyOf = (r: OutlookRow, level: Level) => (level === "itFunction" ? r.itFunction : level === "portfolioId" ? r.portfolioId : r.account);

const matchesRow = (r: OutlookRow, f: DrillFilter) =>
  (!f.itFunction || r.itFunction === f.itFunction) && (!f.portfolioId || r.portfolioId === f.portfolioId) && (!f.account || r.account === f.account);
const matchesBudget = (b: BudgetLine, f: DrillFilter) =>
  (!f.itFunction || itFunctionOf(b.costCenter) === f.itFunction) && (!f.portfolioId || b.portfolioId === f.portfolioId) && (!f.account || b.account === f.account);

function finish(key: string, label: string, actual: Cents, forecast: Cents, budget: Cents): VarianceRow {
  const outlook = actual + forecast;
  const variance = outlook - budget;
  return { key, label, actual, forecast, outlook, budget, variance, variancePct: budget === 0 ? null : variance / budget, material: isMaterial(variance, budget) };
}

/** Outlook against budget for one year, by one level, within a filter. Sorted by outlook, largest first. */
export function varianceBy(rows: readonly OutlookRow[], budget: readonly BudgetLine[], year: number, level: Level, filter: DrillFilter = {}): VarianceRow[] {
  const acc = new Map<string, { actual: Cents; forecast: Cents; budget: Cents }>();
  const get = (k: string) => acc.get(k) ?? (acc.set(k, { actual: 0, forecast: 0, budget: 0 }), acc.get(k)!);
  for (const r of rows) {
    if (yearOf(r.period) !== year || !matchesRow(r, filter)) continue;
    const v = get(rowKeyOf(r, level));
    if (r.isActual) v.actual += r.amountUsd;
    else v.forecast += r.amountUsd;
  }
  for (const b of budget) {
    if (yearOf(b.period) !== year || !matchesBudget(b, filter)) continue;
    get(budgetKeyOf(b, level)).budget += b.amountUsd;
  }
  return [...acc.entries()]
    .map(([k, v]) => finish(k, labelOf(level, k), v.actual, v.forecast, v.budget))
    .sort((a, b) => b.outlook - a.outlook || a.key.localeCompare(b.key));
}

/** The total of a filter for one year. */
export function varianceTotal(rows: readonly OutlookRow[], budget: readonly BudgetLine[], year: number, filter: DrillFilter = {}): VarianceRow {
  let actual = 0, forecast = 0, bud = 0;
  for (const r of rows) {
    if (yearOf(r.period) !== year || !matchesRow(r, filter)) continue;
    if (r.isActual) actual += r.amountUsd;
    else forecast += r.amountUsd;
  }
  for (const b of budget) if (yearOf(b.period) === year && matchesBudget(b, filter)) bud += b.amountUsd;
  return finish("TOTAL", "Total", actual, forecast, bud);
}

/** The bottom of the drill-down: the lines of a filter, by entity, cost center, account, portfolio and month. */
export function glLines(rows: readonly OutlookRow[], year: number, filter: DrillFilter): OutlookRow[] {
  const acc = new Map<string, OutlookRow>();
  for (const r of rows) {
    if (yearOf(r.period) !== year || !matchesRow(r, filter)) continue;
    const k = `${r.entity}|${r.costCenter}|${r.account}|${r.portfolioId}|${r.period}`;
    const v = acc.get(k);
    if (v) v.amountUsd += r.amountUsd;
    else acc.set(k, { ...r });
  }
  return [...acc.values()].sort((a, b) => a.period.localeCompare(b.period) || a.entity.localeCompare(b.entity) || a.costCenter.localeCompare(b.costCenter) || a.account.localeCompare(b.account) || a.portfolioId.localeCompare(b.portfolioId));
}

/** Variance map: IT function by account, for a heatmap. */
export function varianceMap(rows: readonly OutlookRow[], budget: readonly BudgetLine[], year: number): { itFunction: string; account: string; cell: VarianceRow }[] {
  const out: { itFunction: string; account: string; cell: VarianceRow }[] = [];
  for (const f of IT_FUNCTIONS) {
    for (const r of varianceBy(rows, budget, year, "account", { itFunction: f.code })) out.push({ itFunction: f.code, account: r.key, cell: r });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Headline: outlook, gap to budget, band, gap closure
// ---------------------------------------------------------------------------------------------

export interface BandMonth {
  period: Period;
  forecastUsd: Cents;
  p10Usd: Cents | null;
  p90Usd: Cents | null;
}

export interface Headline {
  year: number;
  cutoff: Period;
  actual: Cents;
  forecast: Cents;
  outlook: Cents;
  budget: Cents;
  variance: Cents;
  variancePct: number;
  priorYearOutlook: Cents;
  growth: number;
  budgetGrowth: number;
  /** Outlook with every forecast month at its P10 / P90 (monthly bands added up; conservative). */
  p10: Cents | null;
  p90: Cents | null;
  /** Savings levers scenario against the Base, gross IT cost in the year (negative = saves cost). */
  levers: Cents;
  /** Net expected effect of the risks and opportunities register in the year (positive = cost up). */
  netExpectedRo: Cents;
  /** Gap to budget after the levers and the register's expected value. Indicative: a lever and an item may overlap. */
  remainingGap: Cents;
}

export function headline(args: {
  rows: readonly OutlookRow[];
  budget: readonly BudgetLine[];
  year: number;
  cutoff: Period;
  band: readonly BandMonth[];
  leversGross: Cents;
  netExpectedRo: Cents;
}): Headline {
  const { rows, budget, year, cutoff, band } = args;
  const t = varianceTotal(rows, budget, year);
  const prior = varianceTotal(rows, budget, year - 1);
  // Band: actual months stay as they are; each forecast month moves to its P10 or P90.
  const inYear = band.filter((b) => yearOf(b.period) === year);
  const covered = inYear.length > 0 && inYear.every((b) => b.p10Usd !== null && b.p90Usd !== null);
  const forecastMonths = new Set(rows.filter((r) => !r.isActual && yearOf(r.period) === year).map((r) => r.period));
  const bandOk = covered && forecastMonths.size === inYear.length;
  const shift = (pick: (b: BandMonth) => Cents | null) => inYear.reduce((s, b) => s + (pick(b)! - b.forecastUsd), 0);
  return {
    year, cutoff,
    actual: t.actual, forecast: t.forecast, outlook: t.outlook, budget: t.budget, variance: t.variance,
    variancePct: t.budget === 0 ? 0 : t.variance / t.budget,
    priorYearOutlook: prior.outlook,
    growth: prior.outlook === 0 ? 0 : t.outlook / prior.outlook - 1,
    budgetGrowth: prior.outlook === 0 ? 0 : t.budget / prior.outlook - 1,
    p10: bandOk ? t.outlook + shift((b) => b.p10Usd) : null,
    p90: bandOk ? t.outlook + shift((b) => b.p90Usd) : null,
    levers: args.leversGross,
    netExpectedRo: args.netExpectedRo,
    remainingGap: t.variance + args.leversGross + args.netExpectedRo,
  };
}

/** Gross IT cost of forecast lines in a year (the scenario basis for the savings levers). */
export const grossForecastInYear = (lines: readonly ForecastLine[], year: number): Cents =>
  lines.reduce((s, l) => (yearOf(l.period) === year && GROSS_ACCOUNTS.has(l.account) ? s + l.amountUsd : s), 0);

// ---------------------------------------------------------------------------------------------
// Commentary: a draft for every material variance, from figures the engine calculated
// ---------------------------------------------------------------------------------------------

export interface CommentaryDraft {
  /** Account code, or "OTHER" for the variances below materiality added up. */
  key: string;
  label: string;
  row: VarianceRow;
  material: boolean;
  draft: string;
}

const M = (c: Cents) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 1e8).toFixed(1)}M`;
const SM = (c: Cents) => {
  const s = (Math.abs(c) / 1e8).toFixed(1);
  return `${s === "0.0" ? "" : c > 0 ? "+" : "-"}$${s}M`;
};
const P = (x: number | null) => (x === null ? "n/a" : `${x > 0 ? "+" : x < 0 ? "-" : ""}${Math.abs(x * 100).toFixed(1)}%`);

const METHOD_TEXT: Record<Method, string> = {
  driver: "driver route (volumes times unit cost)",
  schedule: "schedule route (asset register)",
  run_rate: "run rate",
  linear_trend: "linear trend",
  seasonal_naive_growth: "seasonal pattern with growth",
};

/**
 * Commentary drafts by account for one year: one per material variance, the rest rolled into "Other".
 * Every figure comes from the engine; the Finance Manager edits the text and signs it off.
 */
export function commentaryDrafts(rows: readonly OutlookRow[], budget: readonly BudgetLine[], year: number, cutoff: Period, methods: Record<string, Method>): CommentaryDraft[] {
  const byAccount = varianceBy(rows, budget, year, "account").sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance));
  const material = byAccount.filter((r) => r.material);
  const other = byAccount.filter((r) => !r.material);
  // Budget for the months already closed in the year, for a like-for-like year-to-date view.
  const closedBudget = (account: string) => budget.reduce((s, b) => (b.account === account && yearOf(b.period) === year && b.period <= cutoff ? s + b.amountUsd : s), 0);
  const drafts: CommentaryDraft[] = material.map((r) => {
    const fns = varianceBy(rows, budget, year, "itFunction", { account: r.key }).sort((a, b) => b.variance * Math.sign(r.variance) - a.variance * Math.sign(r.variance));
    const pfs = varianceBy(rows, budget, year, "portfolioId", { account: r.key }).sort((a, b) => b.variance * Math.sign(r.variance) - a.variance * Math.sign(r.variance));
    const top = fns[0]!;
    const topPf = pfs[0]!;
    const dir = r.variance > 0 ? "above" : "below";
    const parts = [
      `${r.label}: outlook ${M(r.outlook)} is ${M(Math.abs(r.variance))} (${P(r.variancePct)}) ${dir} the budget of ${M(r.budget)}.`,
      `Largest by IT function: ${top.label} ${SM(top.variance)}; by portfolio: ${topPf.label} ${SM(topPf.variance)}.`,
    ];
    if (r.actual !== 0) {
      const b = closedBudget(r.key);
      const ytd = r.actual - b;
      parts.push(`Closed months to ${cutoff}: ${SM(ytd)} against budget${b ? ` (${P(ytd / b)})` : ""}, so the forecast ${Math.abs(r.variance - ytd) > Math.abs(ytd) ? "adds most of the gap" : "continues the trend"}.`);
    }
    const m = methods[r.key];
    if (m) parts.push(`Forecast by ${METHOD_TEXT[m]}.`);
    return { key: r.key, label: r.label, row: r, material: true, draft: parts.join(" ") };
  });
  if (other.length) {
    const sumOf = (f: (x: VarianceRow) => Cents) => other.reduce((s, x) => s + f(x), 0);
    const row = finish("OTHER", "Other", sumOf((x) => x.actual), sumOf((x) => x.forecast), sumOf((x) => x.budget));
    row.material = false;
    drafts.push({
      key: "OTHER", label: "Other", row, material: false,
      draft: `${other.length} accounts below materiality (5% and $0.25M) add up to ${SM(row.variance)}: ${other.map((x) => `${x.label} ${SM(x.variance)}`).join(", ")}.`,
    });
  }
  return drafts;
}

// ---------------------------------------------------------------------------------------------
// IT KPIs
// ---------------------------------------------------------------------------------------------

export type DriverName = DriverRow["driver"];

/**
 * Volumes for the forecast months, from the forecast's own planning assumptions: IT FTEs grow by the hiring
 * plan, employees and licence seats by the employee plan, cloud units by their 12-month log-linear trend.
 * Contractor numbers are not projected (the contractor forecast is statistical, in cost).
 */
export function projectDrivers(drivers: readonly DriverRow[], cutoff: Period, to: Period): DriverRow[] {
  const horizon = periodRange(addMonths(cutoff, 1), to);
  const hist = new Map<string, DriverRow[]>();
  for (const d of drivers) {
    if (d.period > cutoff) continue;
    const k = `${d.driver}|${d.entity}|${d.costCenter}`;
    (hist.get(k) ?? hist.set(k, []).get(k)!).push(d);
  }
  const out: DriverRow[] = [];
  for (const [k, xs] of hist) {
    const [driver, entity, costCenter] = k.split("|") as [DriverName, string, string];
    if (driver === "contractors") continue;
    xs.sort((a, b) => a.period.localeCompare(b.period));
    const v0 = xs.at(-1)!.value;
    const slope = driver === "cloud_units" ? olsSlope(xs.slice(-12).map((x) => Math.log(Math.max(1, x.value)))) : 0;
    horizon.forEach((p, i) => {
      const t = i + 1;
      const value = driver === "it_fte" ? v0 * (1 + ASSUMPTIONS.fteGrowthPerYear) ** (t / 12)
        : driver === "cloud_units" ? v0 * Math.exp(slope * t)
        : v0 * (1 + ASSUMPTIONS.employeeGrowthPerYear) ** (t / 12);
      out.push({ driver, entity, costCenter, period: p, value });
    });
  }
  return out;
}

export interface Kpi {
  id: string;
  name: string;
  unit: "usd" | "share" | "ratio";
  decision: string;
  definition: string;
  /** Value by year; null where it cannot be calculated. */
  values: Record<number, number | null>;
  /** Which direction is favorable (used for the tone of the change); "neither" for a mix measure. */
  better: "lower" | "higher" | "neither";
}

/**
 * IT KPIs by year. Cost is the gross outlook (actual + forecast). Volumes are actual drivers for closed months and
 * projected drivers for forecast months. Run and change shares use the portfolio split; capitalization uses the
 * IGCS postings of the version of record.
 */
export function itKpis(args: {
  rows: readonly OutlookRow[];
  drivers: readonly DriverRow[];
  cutoff: Period;
  plPostings: readonly PlPosting[];
  years: readonly number[];
}): Kpi[] {
  const { rows, cutoff, plPostings, years } = args;
  const last = `${Math.max(...years)}-12`;
  const vols = [...args.drivers.filter((d) => d.period <= cutoff), ...projectDrivers(args.drivers, cutoff, last)];
  const cost = (year: number, pred: (r: OutlookRow) => boolean) => rows.reduce((s, r) => (yearOf(r.period) === year && pred(r) ? s + r.amountUsd : s), 0);
  const volume = (year: number, driver: DriverName) => vols.reduce((s, d) => (d.driver === driver && yearOf(d.period) === year ? s + d.value : s), 0);
  const months = (year: number, driver: DriverName) => new Set(vols.filter((d) => d.driver === driver && yearOf(d.period) === year).map((d) => d.period)).size;
  const avg = (year: number, driver: DriverName) => (months(year, driver) === 12 ? volume(year, driver) / 12 : null);
  const ctb = new Set(PORTFOLIOS.filter((p) => p.type !== "RTB").map((p) => p.id));
  const posting = (year: number, account: string) => plPostings.reduce((s, p) => (p.account === account && yearOf(p.period) === year ? s + p.amountUsd : s), 0);
  const per = (f: (y: number) => number | null) => Object.fromEntries(years.map((y) => [y, f(y)]));
  const dollars = (c: Cents) => c / 100;
  const total = (y: number) => cost(y, () => true);
  const div = (a: number, b: number | null) => (b ? a / b : null);

  return [
    {
      id: "cost_per_employee", name: "IT cost per employee", unit: "usd", better: "lower",
      decision: "Set IT charges to business units",
      definition: "Gross IT cost (actual + forecast) divided by the average number of employees.",
      values: per((y) => div(dollars(total(y)), avg(y, "employees"))),
    },
    {
      id: "people_cost_per_fte", name: "People cost per IT FTE", unit: "usd", better: "lower",
      decision: "Hire employees or use contractors",
      definition: "IT salaries and on-costs (6100, 6110) divided by the average number of IT FTEs.",
      values: per((y) => div(dollars(cost(y, (r) => r.account === "6100" || r.account === "6110")), avg(y, "it_fte"))),
    },
    {
      id: "contractor_share", name: "Contractor share of people cost", unit: "share", better: "lower",
      decision: "Hire employees or use contractors",
      definition: "IT contractors (6200) as a share of salaries, on-costs and contractors (6100, 6110, 6200).",
      values: per((y) => div(cost(y, (r) => r.account === "6200"), cost(y, (r) => ["6100", "6110", "6200"].includes(r.account)))),
    },
    {
      id: "cloud_per_unit", name: "Cloud cost per unit", unit: "usd", better: "lower",
      decision: "Control cloud and licence spend",
      definition: "Cloud hosting (6400) divided by the cloud units consumed in the year.",
      values: per((y) => (months(y, "cloud_units") === 12 ? div(dollars(cost(y, (r) => r.account === "6400")), volume(y, "cloud_units")) : null)),
    },
    {
      id: "licence_per_seat", name: "Licence cost per seat per month", unit: "usd", better: "lower",
      decision: "Control cloud and licence spend",
      definition: "Software licences (6300) divided by the licence seat-months in the year.",
      values: per((y) => (months(y, "licence_seats") === 12 ? div(dollars(cost(y, (r) => r.account === "6300")), volume(y, "licence_seats")) : null)),
    },
    {
      id: "change_share", name: "Change-the-business share", unit: "share", better: "neither",
      decision: "Fund, delay or stop a CTB initiative",
      definition: "Cost of CTB initiatives and products as a share of gross IT cost (Unallocated counts as run).",
      values: per((y) => div(cost(y, (r) => ctb.has(r.portfolioId)), total(y))),
    },
    {
      id: "capitalization_rate", name: "IGCS capitalization rate", unit: "share", better: "neither",
      decision: "Understand the capitalization effect",
      definition: "Capitalized own work (6900 credit) as a share of gross IT cost.",
      values: per((y) => div(-posting(y, "6900"), total(y))),
    },
    {
      id: "amortization_vs_capitalized", name: "IGCS amortization per $1 capitalized", unit: "ratio", better: "lower",
      decision: "Understand the capitalization effect",
      definition: "IGCS amortization and impairment (6810, 6820) divided by the amount capitalized (6900). Above 1, amortization and impairment of earlier projects exceed the cost now being capitalized, so capitalization adds to EBIT cost this year.",
      values: per((y) => div(posting(y, "6810") + posting(y, "6820"), -posting(y, "6900"))),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// IGCS amortization outlook
// ---------------------------------------------------------------------------------------------

export interface AmortizationYear {
  year: number;
  /** Capitalized own work (positive amount). */
  capitalized: Cents;
  amortization: Cents;
  impairment: Cents;
  /** Net effect on EBIT of the capitalization: amortization + impairment - capitalized (positive = cost). */
  netEbitEffect: Cents;
  isOutlook: boolean;
}

/** Capitalization against the amortization it creates, by year, including the outlook after the forecast horizon. */
export function amortizationOutlook(plPostings: readonly PlPosting[], cutoff: Period, years: readonly number[]): AmortizationYear[] {
  return years.map((year) => {
    const sumOf = (account: string) => plPostings.reduce((s, p) => (p.account === account && yearOf(p.period) === year ? s + p.amountUsd : s), 0);
    const capitalized = -sumOf("6900");
    const amortization = sumOf("6810");
    const impairment = sumOf("6820");
    return { year, capitalized, amortization, impairment, netEbitEffect: amortization + impairment - capitalized, isOutlook: `${year}-12` > cutoff };
  });
}
