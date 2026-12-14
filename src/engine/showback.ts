/**
 * Showback: the IT cost each business unit consumes.
 *
 * Each portfolio's P&L cost (reconciled actuals, less capitalized IGCS, plus amortization and impairment)
 * is split across business units by that portfolio's allocation key, for example ERP by users and
 * the Service Desk by tickets. Unallocated cost is split by headcount, so showback always adds up to
 * the full P&L cost of IT.
 */
import { sum, type Cents } from "./money";
import { periodRange, monthOf, type Period } from "./period";
import { Rng } from "./rng";
import { BUSINESS_UNITS, ENTITIES, FIRST_ACTUAL, LAST_ACTUAL, PORTFOLIOS, type BusinessUnit } from "./masterdata";
import { employees } from "./generate";
import { splitProportionally } from "./reconcile";

export type AllocationKey = keyof BusinessUnit["keys"];

export interface AllocationKeyRow {
  businessUnit: string;
  key: AllocationKey;
  period: Period;
  value: number;
}

export interface ShowbackLine {
  portfolioId: string;
  businessUnit: string;
  period: Period;
  allocationKey: AllocationKey;
  keyShare: number;
  amountUsd: Cents;
}

/** Monthly allocation-key volumes per business unit, with gentle trends (R&D's cloud use grows fastest). */
export function allocationKeys(seed = 77): AllocationKeyRow[] {
  const rng = new Rng(seed);
  const rows: AllocationKeyRow[] = [];
  const periods = periodRange(FIRST_ACTUAL, LAST_ACTUAL);
  periods.forEach((p, t) => {
    const headcount = sum(ENTITIES.map((e) => employees(e, p)));
    const totals: Record<AllocationKey, number> = {
      headcount,
      users: Math.round(headcount * 0.45),
      tickets: Math.round(headcount * 0.3 * (monthOf(p) === 1 || monthOf(p) === 9 ? 1.2 : 1)),
      cloud_tags: Math.round(2_500_000 * 1.02 ** t), // tagged cloud spend in USD
      revenue: Math.round(330_000_000 * 1.004 ** t), // monthly revenue in USD
    };
    for (const bu of BUSINESS_UNITS) {
      for (const key of Object.keys(totals) as AllocationKey[]) {
        const trend = key === "cloud_tags" && bu.id === "BU-RND" ? 1.01 ** t : 1;
        rows.push({ businessUnit: bu.id, key, period: p, value: Math.round(totals[key] * bu.keys[key] * trend * (1 + rng.normal(0, 0.02))) });
      }
    }
  });
  return rows;
}

/** Split each portfolio's monthly P&L cost (USD cents) across business units by its allocation key. */
export function showback(
  costByPortfolioPeriod: ReadonlyMap<string, Cents>, // key: portfolioId|period
  keys: readonly AllocationKeyRow[],
): ShowbackLine[] {
  const byKeyPeriod = new Map<string, AllocationKeyRow[]>();
  for (const r of keys) {
    const k = `${r.key}|${r.period}`;
    byKeyPeriod.set(k, [...(byKeyPeriod.get(k) ?? []), r]);
  }
  const out: ShowbackLine[] = [];
  for (const [k, cost] of [...costByPortfolioPeriod.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [portfolioId, period] = k.split("|") as [string, Period];
    const pf = PORTFOLIOS.find((p) => p.id === portfolioId);
    const key: AllocationKey = pf?.allocationKey ?? "headcount";
    const rows = byKeyPeriod.get(`${key}|${period}`);
    if (!rows || cost === 0) continue;
    const total = sum(rows.map((r) => r.value));
    const parts = splitProportionally(cost, rows.map((r) => r.value));
    rows.forEach((r, i) => out.push({
      portfolioId, businessUnit: r.businessUnit, period, allocationKey: key,
      keyShare: Math.round((r.value / total) * 1e6) / 1e6, amountUsd: parts[i] ?? 0,
    }));
  }
  return out;
}

export interface DivisionShare {
  portfolioId: string;
  businessUnit: string;
  period: Period;
  allocationKey: AllocationKey;
  /** Share of the portfolio's cost charged to the business unit; the shares of a portfolio and month add up to 1. */
  share: number;
  isActual: boolean;
}

/**
 * Division shares for the detail pages of the Power BI report: the share of each portfolio's cost that each
 * business unit (division) carries, by month, for actuals, budget and forecast alike. Actual months use that
 * month's allocation keys (the showback shares). Months after the last actual hold the last actual month's
 * shares, because keys are only measured once a month is closed. Shares are rounded to 6 decimals and the
 * rounding difference goes to the largest share, so every portfolio and month adds up to exactly 1 and the
 * divisions always add up to the company total.
 */
export function divisionShares(keys: readonly AllocationKeyRow[], to: Period): DivisionShare[] {
  const byKeyPeriod = new Map<string, AllocationKeyRow[]>();
  for (const r of keys) {
    const k = `${r.key}|${r.period}`;
    byKeyPeriod.set(k, [...(byKeyPeriod.get(k) ?? []), r]);
  }
  const out: DivisionShare[] = [];
  for (const period of periodRange(FIRST_ACTUAL, to)) {
    const isActual = period <= LAST_ACTUAL;
    const keyPeriod = isActual ? period : LAST_ACTUAL;
    for (const pf of PORTFOLIOS) {
      const rows = byKeyPeriod.get(`${pf.allocationKey}|${keyPeriod}`);
      if (!rows?.length) continue;
      const total = sum(rows.map((r) => r.value));
      const micro = rows.map((r) => Math.round((r.value / total) * 1e6));
      const largest = micro.indexOf(Math.max(...micro));
      micro[largest]! += 1e6 - sum(micro);
      rows.forEach((r, i) => out.push({ portfolioId: pf.id, businessUnit: r.businessUnit, period, allocationKey: pf.allocationKey, share: micro[i]! / 1e6, isActual }));
    }
  }
  return out;
}
