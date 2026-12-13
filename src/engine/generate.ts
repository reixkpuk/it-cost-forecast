/**
 * Generator for the imagined data of Example Inc. Seeded, so every build produces identical data.
 *
 * It creates the source GL (truth), a portfolio GL that deliberately does not match it (the cases the
 * reconciliation must handle), FX rates, operational drivers and the annual budgets.
 */
import { toCents, type Cents } from "./money";
import { addMonths, monthOf, periodRange, yearOf, type Period } from "./period";
import { Rng } from "./rng";
import {
  ACCOUNTS,
  BUDGET_YEARS,
  EMPLOYEES_START,
  ENTITIES,
  FIRST_ACTUAL,
  FUNCTION_PORTFOLIO_SPLIT,
  FX_START,
  IT_FUNCTIONS,
  LAST_ACTUAL,
  LAST_FORECAST,
  LEGACY_COST_CENTERS,
  PORTFOLIOS,
  costCenterCode,
  type Account,
  type Entity,
} from "./masterdata";
import type { PortfolioLine, SourceLine } from "./types";
import { hardwareDepreciationLc, hardwareRegister, type HardwareVintage } from "./assets";

export interface FxRate {
  currency: string;
  period: Period;
  averageRate: number;
  closingRate: number;
  budgetRate: number;
  isActual: boolean;
}

export interface DriverRow {
  driver: "it_fte" | "contractors" | "employees" | "licence_seats" | "cloud_units";
  entity: string;
  costCenter: string;
  period: Period;
  value: number;
}

export interface BudgetLine {
  entity: string;
  account: string;
  costCenter: string;
  portfolioId: string;
  period: Period;
  amountUsd: Cents;
}

export interface GeneratedData {
  sourceGl: SourceLine[];
  portfolioGl: PortfolioLine[];
  fx: FxRate[];
  drivers: DriverRow[];
  budget: BudgetLine[];
  mapAccount: Map<string, string>;
  mapCostCenter: Map<string, string>;
  hardware: HardwareVintage[];
  /** Average rate with a fallback to the nearest month available (for dates outside the table). */
  fxAverage: (currency: string, period: Period) => number;
  fxClosing: (currency: string, period: Period) => number;
}

const monthIndex = (p: Period) => (yearOf(p) - yearOf(FIRST_ACTUAL)) * 12 + monthOf(p) - monthOf(FIRST_ACTUAL);

/** Number of April salary rounds that have taken effect by period p (from April 2024). */
const salaryRounds = (p: Period) => Math.max(0, yearOf(p) - 2024 + (monthOf(p) >= 4 ? 1 : 0));

const contractorSeason: Record<number, number> = { 1: 0.85, 8: 0.9, 11: 1.15, 12: 1.2 };

/** Noise helper: a multiplicative factor around 1, or exactly 1 when generating expected values. */
const jitter = (rng: Rng | null, sd: number) => (rng ? 1 + rng.normal(0, sd) : 1);

/**
 * Plan or actual. Budgets and the forecast's planning assumptions follow the plan. Actual business in 2026
 * departs from it, so forecast errors are real rather than built in:
 * - hiring runs at 6% a year from April 2026 instead of the 4% HR plan;
 * - the January 2026 licence renewal brought an 8% uplift instead of the contracted 6%;
 * - cloud consumption grows 0.5% a month faster than its trend from April 2026.
 */
export type Basis = "plan" | "actual";
export const DEVIATION_START: Period = "2026-04";
const monthsSince = (p: Period, start: Period) => Math.max(0, monthIndex(p) - monthIndex(start) + 1);
const fteDeviation = (p: Period, basis: Basis) => (basis === "plan" ? 1 : (1.06 / 1.04) ** (monthsSince(p, DEVIATION_START) / 12));
const licenceDeviation = (p: Period, basis: Basis) => (basis === "plan" || yearOf(p) < 2026 ? 1 : 1.08 / 1.06);
const cloudDeviation = (p: Period, basis: Basis) => (basis === "plan" ? 1 : 1.005 ** monthsSince(p, DEVIATION_START));

export function itFte(e: Entity, fnShare: number, p: Period, rng: Rng | null, basis: Basis = "actual"): number {
  return Math.max(1, Math.round(1000 * e.itFteShare * fnShare * 1.04 ** (monthIndex(p) / 12) * fteDeviation(p, basis) * jitter(rng, 0.01)));
}

export function contractors(e: Entity, fnShare: number, p: Period): number {
  return Math.round(300 * e.itFteShare * fnShare * 1.03 ** (monthIndex(p) / 12) * (contractorSeason[monthOf(p)] ?? 1));
}

export const employees = (e: Entity, p: Period) =>
  Math.round(EMPLOYEES_START * e.employeeShare * 1.02 ** (monthIndex(p) / 12));

/** Licence price per seat per month in USD: a 6% uplift at every January renewal in the plan. */
export const licencePrice = (p: Period, basis: Basis = "actual") => 100 * 1.06 ** (yearOf(p) - 2024) * licenceDeviation(p, basis);

export const cloudUnits = (e: Entity, p: Period, rng: Rng | null, basis: Basis = "actual") =>
  Math.round(55_000 * e.cloudShare * 1.02 ** monthIndex(p) * cloudDeviation(p, basis) * jitter(rng, 0.03));

export const cloudUnitCost = (p: Period) => 45 * 0.997 ** monthIndex(p);

/**
 * Monthly cost in USD for one entity, IT function and account.
 * With rng = null it returns the expected value on the plan basis (used for budgets); otherwise actuals with noise.
 */
export function costUsd(e: Entity, fnCode: string, acct: Account, p: Period, rng: Rng | null, basis: Basis = rng ? "actual" : "plan"): number {
  const fn = IT_FUNCTIONS.find((f) => f.code === fnCode)!;
  const m = monthOf(p);
  const t = monthIndex(p);
  switch (acct.kind) {
    case "payroll": {
      const fte = itFte(e, fn.fteShare, p, rng, basis);
      const bonus = m === 3 ? 1.25 : 1;
      return ((fte * e.costPerFteUsd) / 1.22 / 12) * (1 + e.salaryIncrease) ** salaryRounds(p) * bonus * jitter(rng, 0.005);
    }
    case "oncost":
      return costUsd(e, fnCode, { ...acct, kind: "payroll" }, p, rng, basis) * 0.22 * jitter(rng, 0.01);
    case "contractors":
      return contractors(e, fn.contractorShare, p) * e.contractorMonthlyUsd * jitter(rng, 0.03);
    case "licences":
      return employees(e, p) * licencePrice(p, basis) * (acct.functionSplit?.[fnCode] ?? 0) * jitter(rng, 0.01);
    case "saas":
      return 800_000 * e.employeeShare * 1.015 ** t * (acct.functionSplit?.[fnCode] ?? 0) * jitter(rng, 0.02);
    case "cloud":
      return cloudUnits(e, p, rng, basis) * cloudUnitCost(p) * (acct.functionSplit?.[fnCode] ?? 0);
    case "flat": {
      const share = acct.functionSplit?.[fnCode] ?? 0;
      let base = (acct.baseMonthlyUsd ?? 0) * e.employeeShare * share;
      base *= (1 + (acct.annualGrowth ?? 0)) ** (t / 12);
      if (acct.code === "6700") {
        if (fnCode === "PMO") return m % 3 === 0 ? base * 3 * jitter(rng, 0.05) : 0; // billed quarterly
        if (m % 3 === 0) base *= 1.3; // quarter-end invoices
        if (rng?.chance(0.03)) base *= 1.4; // occasional one-off project invoice
      }
      return base * jitter(rng, 0.03);
    }
    case "depreciation":
      throw new Error("Depreciation comes from the hardware register, not from costUsd");
  }
}

/** Accounts booked in each IT function (an account with no split runs in every function). */
const accountRuns = (acct: Account, fnCode: string) =>
  acct.functionSplit ? (acct.functionSplit[fnCode] ?? 0) > 0 : acct.kind !== "contractors" || fnCode !== "EUS";

/** Active portfolio weights for an IT function in a month, normalized to 1. */
export function portfolioWeights(fnCode: string, p: Period): [string, number][] {
  const split = FUNCTION_PORTFOLIO_SPLIT[fnCode] ?? {};
  const active = Object.entries(split).filter(([id]) => {
    const pf = PORTFOLIOS.find((x) => x.id === id)!;
    return p >= pf.activeFrom && (!pf.activeTo || p <= pf.activeTo);
  });
  const total = active.reduce((a, [, w]) => a + w, 0);
  return active.map(([id, w]) => [id, w / total]);
}

export function generateFx(rng: Rng): FxRate[] {
  const out: FxRate[] = [];
  const periods = periodRange(addMonths(FIRST_ACTUAL, -1), LAST_FORECAST);
  for (const ccy of Object.keys(FX_START)) {
    let rate = FX_START[ccy]!;
    const avg = new Map<Period, number>();
    for (const p of periods) {
      if (ccy !== "USD" && p <= LAST_ACTUAL) rate *= 1 + rng.normal(0, 0.015);
      avg.set(p, round6(rate)); // forecast months: flat at the last actual rate
    }
    for (const p of periods) {
      const a = avg.get(p)!;
      const isActual = p <= LAST_ACTUAL;
      const closing = ccy === "USD" || !isActual ? a : round6(a * (1 + rng.normal(0, 0.005)));
      // Budget rate for a fiscal year = the actual average rate of November of the year before.
      const budgetRate = avg.get(`${yearOf(p) - 1}-11`) ?? avg.get(addMonths(FIRST_ACTUAL, -1))!;
      out.push({ currency: ccy, period: p, averageRate: a, closingRate: closing, budgetRate, isActual });
    }
  }
  return out;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function generate(seed = 20261213): GeneratedData {
  const rng = new Rng(seed);
  const fx = generateFx(rng);
  const fxAvg = new Map(fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  const fxAverage = fxLookup(fx, "averageRate");
  const fxClosing = fxLookup(fx, "closingRate");
  const budgetRate = fxLookup(fx, "budgetRate");
  const hardware = hardwareRegister(fxAverage);
  // Budgets include the planned refresh of every budget year, so the budget register runs to the last budget year.
  const budgetHardware = hardwareRegister(fxAverage, Math.max(...BUDGET_YEARS));
  const actualPeriods = periodRange(FIRST_ACTUAL, LAST_ACTUAL);

  const sourceGl: SourceLine[] = [];
  const portfolioGl: PortfolioLine[] = [];
  const drivers: DriverRow[] = [];
  const budget: BudgetLine[] = [];

  const pfAccount = new Map(ACCOUNTS.map((a) => [a.code, a.portfolioCode]));
  const pfCostCenter = (cc: string) => LEGACY_COST_CENTERS[cc] ?? cc;

  for (const e of ENTITIES) {
    for (const p of actualPeriods) {
      const rate = fxAvg.get(`${e.currency}|${p}`)!;
      drivers.push({ driver: "employees", entity: e.id, costCenter: "", period: p, value: employees(e, p) });
      drivers.push({ driver: "licence_seats", entity: e.id, costCenter: costCenterCode(e.id, "EUS"), period: p, value: employees(e, p) });
      drivers.push({ driver: "cloud_units", entity: e.id, costCenter: costCenterCode(e.id, "INF"), period: p, value: cloudUnits(e, p, null) });

      for (const fn of IT_FUNCTIONS) {
        const cc = costCenterCode(e.id, fn.code);
        drivers.push({ driver: "it_fte", entity: e.id, costCenter: cc, period: p, value: itFte(e, fn.fteShare, p, null) });
        if (fn.contractorShare > 0) {
          drivers.push({ driver: "contractors", entity: e.id, costCenter: cc, period: p, value: contractors(e, fn.contractorShare, p) });
        }

        for (const acct of ACCOUNTS) {
          if (!accountRuns(acct, fn.code)) continue;
          const S = acct.kind === "depreciation"
            ? hardwareDepreciationLc(hardware, e.id, cc, p)
            : toCents(costUsd(e, fn.code, acct, p, rng) * rate);
          if (S === 0) continue;
          sourceGl.push({ entity: e.id, currency: e.currency, account: acct.code, costCenter: cc, period: p, amountLc: S });

          // Portfolio GL: the same cost by portfolio, with realistic disagreements.
          const weights = portfolioWeights(fn.code, p);
          const r = rng.next();
          if (r > 0.93 && r <= 0.955 && p > FIRST_ACTUAL) continue; // portfolio lines missing entirely
          const keyBias = r <= 0.8 ? rng.normal(0, 0.008) : r <= 0.93 ? rng.uniform(-0.15, -0.06) : rng.normal(0, 0.008);
          // Quarterly PMO services are sometimes booked a month late in the portfolio GL (timing difference).
          const late = acct.code === "6700" && fn.code === "PMO" && rng.chance(0.25);
          for (const [pid, w] of weights) {
            portfolioGl.push({
              entity: e.id, currency: e.currency, account: pfAccount.get(acct.code)!, costCenter: pfCostCenter(cc),
              portfolioId: pid, period: late ? addMonths(p, 1) : p,
              amountLc: Math.round(S * w * (1 + keyBias) * (1 + rng.normal(0, 0.01))),
            });
          }
        }
      }
    }
  }

  injectEdgeCases(rng, sourceGl, portfolioGl, pfCostCenter);

  // Budgets: expected cost (no noise) adjusted by each account's budget bias, in USD, by portfolio.
  for (const year of BUDGET_YEARS) {
    for (const p of periodRange(`${year}-01`, `${year}-12`)) {
      for (const e of ENTITIES) {
        for (const fn of IT_FUNCTIONS) {
          for (const acct of ACCOUNTS) {
            if (!accountRuns(acct, fn.code)) continue;
            const usd = (acct.kind === "depreciation"
              ? hardwareDepreciationLc(budgetHardware, e.id, costCenterCode(e.id, fn.code), p) / 100 / budgetRate(e.currency, p)
              : costUsd(e, fn.code, acct, p, null)) * (1 + acct.budgetBias);
            if (usd === 0) continue;
            for (const [pid, w] of portfolioWeights(fn.code, p)) {
              budget.push({ entity: e.id, account: acct.code, costCenter: costCenterCode(e.id, fn.code), portfolioId: pid, period: p, amountUsd: toCents(usd * w) });
            }
          }
        }
      }
    }
  }

  const mapAccount = new Map(ACCOUNTS.map((a) => [a.portfolioCode, a.code]));
  const mapCostCenter = new Map<string, string>();
  for (const e of ENTITIES) for (const fn of IT_FUNCTIONS) {
    const cc = costCenterCode(e.id, fn.code);
    mapCostCenter.set(pfCostCenter(cc), cc);
  }

  return { sourceGl, portfolioGl, fx, drivers, budget, mapAccount, mapCostCenter, hardware, fxAverage, fxClosing };
}

/** Rate lookup that falls back to the first or last month in the table for dates outside it. */
function fxLookup(fx: readonly FxRate[], field: "averageRate" | "closingRate" | "budgetRate") {
  const m = new Map(fx.map((r) => [`${r.currency}|${r.period}`, r[field]]));
  const periods = [...new Set(fx.map((r) => r.period))].sort();
  const first = periods[0]!;
  const last = periods.at(-1)!;
  return (currency: string, period: Period): number => {
    const p = period < first ? first : period > last ? last : period;
    const v = m.get(`${currency}|${p}`);
    if (v === undefined) throw new Error(`No ${field} for ${currency} ${period}`);
    return v;
  };
}

/** A handful of deliberate problem cases, so every reconciliation rule is exercised by the demo data. */
function injectEdgeCases(
  rng: Rng,
  sourceGl: SourceLine[],
  portfolioGl: PortfolioLine[],
  pfCostCenter: (cc: string) => string,
) {
  const depreciation = sourceGl.filter((s) => s.account === "6800");
  // 1. Credit notes: the source shows a reversal while the portfolio GL still shows a cost (opposite signs).
  for (let i = 0; i < 3; i++) {
    const s = rng.pick(depreciation);
    s.amountLc = -Math.round(s.amountLc * 0.2);
  }
  // 2. Reclassifications that nearly cancel out in the portfolio GL.
  const saas = sourceGl.filter((s) => s.account === "6310");
  for (let i = 0; i < 2; i++) {
    const s = rng.pick(saas);
    const lines = portfolioGl.filter(
      (l) => l.entity === s.entity && l.account === "6310" && l.costCenter === pfCostCenter(s.costCenter) && l.period === s.period,
    );
    if (lines.length < 2) continue;
    const [a, b] = lines as [PortfolioLine, PortfolioLine];
    b.amountLc = -Math.round(a.amountLc * 0.95);
    for (const l of lines.slice(2)) l.amountLc = 0;
    s.amountLc = Math.round(a.amountLc * 0.06);
  }
  // 3. Portfolio lines with no source anywhere near them (they will be removed and logged).
  for (let i = 0; i < 6; i++) {
    const s = rng.pick(sourceGl);
    const cc = s.costCenter.replace(/-[A-Z]+$/, "-PMO");
    portfolioGl.push({ ...s, account: "6600", costCenter: pfCostCenter(cc), portfolioId: "CTB-DPL", amountLc: Math.round(s.amountLc * 0.02) || 50_000 });
  }
  // 4. One line with an account code nobody mapped.
  const any = rng.pick(portfolioGl);
  portfolioGl.push({ ...any, account: "6999", amountLc: 125_000 });
}
