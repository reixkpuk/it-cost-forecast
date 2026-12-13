/**
 * Milestone 1: the forecast.
 *
 * Every account follows one route:
 * - schedule: known in advance from an asset register (hardware depreciation, IGCS amortization);
 * - driver: a driver plan times a rate (IT payroll and on-costs, licences, cloud hosting);
 * - statistical: run rate, linear trend, or seasonal naive + growth, chosen by FP&A per account,
 *   with an expanding-window backtest (ranked by WAPE) as the recommendation.
 *
 * Forecasts run per entity x account x cost center in local currency, are split to portfolios by their
 * latest share, and are translated to USD at the cutoff month's average rate (constant currency).
 * Each month the forecast is locked as a version, so its accuracy can be measured later.
 */
import { sum, toUsd, type Cents } from "./money";
import { addMonths, monthOf, periodRange, type Period } from "./period";
import {
  ACCOUNTS, ENTITIES, FIRST_ACTUAL, HARDWARE, IMPAIRMENTS, LAST_FORECAST, PORTFOLIOS,
} from "./masterdata";
import { hardwareDepreciationLc, igcsPortfolios, runAssets, type AssetResult, type HardwareVintage, type TimeTracking } from "./assets";
import { UNALLOCATED } from "./reconcile";
import type { AllocatedLine, SourceLine } from "./types";
import type { DriverRow } from "./generate";

export const STAT_METHODS = ["run_rate", "linear_trend", "seasonal_naive_growth"] as const;
export type StatMethod = (typeof STAT_METHODS)[number];
export type Method = StatMethod | "driver" | "schedule";

/** FP&A's method per account (the forecast route of record). */
export const DEFAULT_METHODS: Record<string, Method> = {
  "6100": "driver", "6110": "driver", "6200": "seasonal_naive_growth", "6300": "driver", "6310": "linear_trend",
  "6400": "driver", "6500": "run_rate", "6600": "run_rate", "6700": "seasonal_naive_growth", "6800": "schedule",
};

/** Planning assumptions used by the driver route. */
export const ASSUMPTIONS = {
  fteGrowthPerYear: 0.04, // HR hiring plan
  employeeGrowthPerYear: 0.02, // licence seats follow employees
  licenceUpliftJanuary: 0.06, // contractual uplift at the January renewal
  cloudUnitPriceChangePerMonth: -0.003, // contracted cloud price decrease
  marchBonusFactor: 1.25, // annual bonus paid in March
};

// ---------------------------------------------------------------------------------------------
// Statistical methods
// ---------------------------------------------------------------------------------------------

/** Forecast `h` months ahead from history `y` (oldest first). */
export function statForecast(method: StatMethod, y: readonly number[], h: number): number[] {
  const n = y.length;
  if (n === 0) return Array(h).fill(0);
  switch (method) {
    case "run_rate": {
      const last = y.slice(-3);
      const avg = sum(last) / last.length;
      return Array.from({ length: h }, () => avg);
    }
    case "linear_trend": {
      const w = y.slice(-24);
      const m = w.length;
      const xMean = (m - 1) / 2;
      const yMean = sum(w) / m;
      let num = 0;
      let den = 0;
      w.forEach((v, i) => {
        num += (i - xMean) * (v - yMean);
        den += (i - xMean) ** 2;
      });
      const b = den === 0 ? 0 : num / den;
      return Array.from({ length: h }, (_, k) => yMean + b * (m - 1 + k + 1 - xMean));
    }
    case "seasonal_naive_growth": {
      if (n < 12) return statForecast("run_rate", y, h);
      const g = n >= 24 ? sum(y.slice(-12)) / sum(y.slice(-24, -12)) - 1 : 0;
      const growth = Number.isFinite(g) ? g : 0;
      return Array.from({ length: h }, (_, k) => {
        const base = y[n - 12 + (k % 12)] ?? 0;
        return base * (1 + growth) ** (Math.floor(k / 12) + 1);
      });
    }
  }
}

export interface BacktestResult {
  account: string;
  method: StatMethod;
  wape: number;
  bias: number;
  points: number;
  rank: number;
  /** Relative error quantiles by horizon (1-based index), used for the P10-P90 band. */
  p10ByHorizon: number[];
  p90ByHorizon: number[];
}

/**
 * Expanding-window backtest: for every origin with at least `minTrain` months of history, forecast up to
 * `horizon` months and compare with actuals. Errors are pooled per account across the given series.
 */
export function backtest(
  seriesByAccount: ReadonlyMap<string, readonly (readonly number[])[]>,
  minTrain = 12,
  horizon = 13,
): BacktestResult[] {
  const out: BacktestResult[] = [];
  for (const [account, seriesList] of seriesByAccount) {
    const rows: Omit<BacktestResult, "rank">[] = [];
    for (const method of STAT_METHODS) {
      let absErr = 0;
      let err = 0;
      let actualSum = 0;
      let points = 0;
      const relByH: number[][] = Array.from({ length: horizon }, () => []);
      for (const y of seriesList) {
        for (let t = minTrain; t < y.length; t++) {
          const h = Math.min(horizon, y.length - t);
          const fc = statForecast(method, y.slice(0, t), h);
          for (let k = 0; k < h; k++) {
            const a = y[t + k]!;
            const f = fc[k]!;
            absErr += Math.abs(a - f);
            err += f - a;
            actualSum += Math.abs(a);
            points++;
            if (Math.abs(f) > 0) relByH[k]!.push((a - f) / Math.abs(f));
          }
        }
      }
      rows.push({
        account, method, wape: actualSum ? absErr / actualSum : 0, bias: actualSum ? err / actualSum : 0, points,
        p10ByHorizon: relByH.map((r) => quantile(r, 0.1)), p90ByHorizon: relByH.map((r) => quantile(r, 0.9)),
      });
    }
    rows.sort((a, b) => a.wape - b.wape).forEach((r, i) => out.push({ ...r, rank: i + 1 }));
  }
  return out;
}

export function quantile(xs: readonly number[], q: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

// ---------------------------------------------------------------------------------------------
// A forecast version
// ---------------------------------------------------------------------------------------------

export interface ForecastLine {
  version: string;
  scenario: string;
  entity: string;
  currency: string;
  account: string;
  costCenter: string;
  portfolioId: string;
  period: Period;
  method: Method;
  amountLc: Cents;
  amountUsd: Cents;
}

export interface VersionInput {
  cutoff: Period;
  sourceGl: readonly SourceLine[];
  allocated: readonly AllocatedLine[];
  drivers: readonly DriverRow[];
  hardware: readonly HardwareVintage[];
  tracking: readonly TimeTracking[];
  fxAverage: (currency: string, period: Period) => number;
  fxClosing: (currency: string, period: Period) => number;
  methods?: Record<string, Method>;
}

export const versionId = (cutoff: Period) => `FC-${cutoff}`;

/** Monthly history per entity|account|cost center, in local currency, up to the cutoff. */
export function historySeries(sourceGl: readonly SourceLine[], cutoff: Period): Map<string, number[]> {
  const periods = periodRange(FIRST_ACTUAL, cutoff);
  const idx = new Map(periods.map((p, i) => [p, i]));
  const out = new Map<string, number[]>();
  for (const s of sourceGl) {
    const i = idx.get(s.period);
    if (i === undefined) continue;
    const k = `${s.entity}|${s.account}|${s.costCenter}`;
    const arr = out.get(k) ?? Array(periods.length).fill(0);
    arr[i] += s.amountLc;
    out.set(k, arr);
  }
  return out;
}

export interface VersionResult {
  lines: ForecastLine[];
  /** The asset run on actuals plus this forecast: roll-forward and postings including planned IGCS additions. */
  assets: AssetResult;
}

export function forecastVersion(input: VersionInput): VersionResult {
  const { cutoff } = input;
  const methods = { ...DEFAULT_METHODS, ...input.methods };
  const version = versionId(cutoff);
  const horizon = periodRange(addMonths(cutoff, 1), LAST_FORECAST);
  const H = horizon.length;
  const hist = historySeries(input.sourceGl, cutoff);
  const n = periodRange(FIRST_ACTUAL, cutoff).length;
  const currencyOf = new Map(ENTITIES.map((e) => [e.id, e.currency]));
  const driver = new Map(input.drivers.map((d) => [`${d.driver}|${d.entity}|${d.costCenter}|${d.period}`, d.value]));
  const drv = (name: string, entity: string, cc: string, p: Period) => driver.get(`${name}|${entity}|${cc}|${p}`) ?? 0;
  const lines: Omit<ForecastLine, "portfolioId" | "amountUsd">[] = [];

  // Planned hardware refresh: every January in the horizon, last year's vintage + growth.
  const register: HardwareVintage[] = input.hardware.filter((v) => v.availableForUse <= cutoff);
  for (const p of horizon.filter((x) => monthOf(x) === 1)) {
    for (const v of register.filter((x) => x.availableForUse === `${Number(p.slice(0, 4)) - 1}-01`)) {
      register.push({ ...v, assetId: v.assetId.replace(/\d{4}$/, p.slice(0, 4)), availableForUse: p, costLc: Math.round(v.costLc * (1 + HARDWARE.growth)) });
    }
  }

  for (const [key, y] of hist) {
    const [entity, account, cc] = key.split("|") as [string, string, string];
    const currency = currencyOf.get(entity)!;
    const method = methods[account] ?? "run_rate";
    const e = ENTITIES.find((x) => x.id === entity)!;
    let fc: number[];

    if (method === "schedule") {
      fc = horizon.map((p) => hardwareDepreciationLc(register, entity, cc, p));
    } else if (method === "driver" && (account === "6100" || account === "6110")) {
      const payroll = hist.get(`${entity}|6100|${cc}`)!;
      const fte0 = drv("it_fte", entity, cc, cutoff);
      // Cost per FTE from the last three non-March months, at today's salary level.
      const recent = periodRange(addMonths(cutoff, -3), cutoff).filter((p) => monthOf(p) !== 3).slice(-3);
      const perFte = sum(recent.map((p) => payroll[n - 1 - monthsBack(p, cutoff)]! / Math.max(1, drv("it_fte", entity, cc, p)))) / recent.length;
      let rounds = 0;
      const payFc = horizon.map((p, k) => {
        if (monthOf(p) === 4) rounds++;
        const fte = fte0 * (1 + ASSUMPTIONS.fteGrowthPerYear) ** ((k + 1) / 12);
        return fte * perFte * (1 + e.salaryIncrease) ** rounds * (monthOf(p) === 3 ? ASSUMPTIONS.marchBonusFactor : 1);
      });
      if (account === "6100") fc = payFc;
      else {
        const ratio = sum(y.slice(-12)) / Math.max(1, sum(payroll.slice(-12)));
        fc = payFc.map((v) => v * ratio);
      }
    } else if (method === "driver" && account === "6300") {
      const seats0 = drv("employees", entity, "", cutoff);
      const pricePerSeat = (y[n - 1] ?? 0) / Math.max(1, seats0);
      let uplifts = 0;
      fc = horizon.map((p, k) => {
        if (monthOf(p) === 1) uplifts++;
        return seats0 * (1 + ASSUMPTIONS.employeeGrowthPerYear) ** ((k + 1) / 12) * pricePerSeat * (1 + ASSUMPTIONS.licenceUpliftJanuary) ** uplifts;
      });
    } else if (method === "driver" && account === "6400") {
      const units = periodRange(FIRST_ACTUAL, cutoff).map((p) => drv("cloud_units", entity, `${entity}-INF`, p));
      const recentUnits = units.slice(-3);
      const costPerUnit = sum(y.slice(-3)) / Math.max(1, sum(recentUnits));
      // Unit growth from a log-linear fit over the last 12 months.
      const slope = olsSlope(units.slice(-12).map((u) => Math.log(Math.max(1, u))));
      const u0 = units.at(-1)!;
      fc = horizon.map((_, k) => u0 * Math.exp(slope * (k + 1)) * costPerUnit * (1 + ASSUMPTIONS.cloudUnitPriceChangePerMonth) ** (k + 1));
    } else {
      fc = statForecast(method === "driver" ? "run_rate" : (method as StatMethod), y, H);
    }

    horizon.forEach((p, k) => {
      const v = Math.round(fc[k] ?? 0);
      if (v !== 0) lines.push({ version, scenario: "Base", entity, currency, account, costCenter: cc, period: p, method, amountLc: v });
    });
  }

  // Split to portfolios by the latest three months of reconciled shares, respecting active windows.
  const shares = new Map<string, Map<string, number>>();
  const ccShares = new Map<string, Map<string, number>>();
  const window = periodRange(addMonths(cutoff, -2), cutoff);
  for (const a of input.allocated) {
    if (!window.includes(a.period) || a.portfolioId === UNALLOCATED || a.finalLc <= 0) continue;
    add(shares, `${a.entity}|${a.account}|${a.costCenter}`, a.portfolioId, a.finalLc);
    add(ccShares, `${a.entity}|${a.costCenter}`, a.portfolioId, a.finalLc);
  }
  const out: ForecastLine[] = [];
  const cutoffRate = (ccy: string) => input.fxAverage(ccy, cutoff);
  for (const l of lines) {
    const split = activeSplit(shares.get(`${l.entity}|${l.account}|${l.costCenter}`), l.period)
      ?? activeSplit(ccShares.get(`${l.entity}|${l.costCenter}`), l.period)
      ?? [[UNALLOCATED, 1] as [string, number]];
    const parts = splitCents(l.amountLc, split.map(([, w]) => w));
    split.forEach(([pid], i) => {
      const amountLc = parts[i] ?? 0;
      if (amountLc !== 0) out.push({ ...l, portfolioId: pid, amountLc, amountUsd: toUsd(amountLc, cutoffRate(l.currency)) });
    });
  }

  // IGCS: capitalize forecast development cost and add the amortization schedule.
  const devShare = new Map<string, number>();
  for (const pf of igcsPortfolios()) {
    for (const e of ENTITIES) {
      const recent = input.tracking.filter((t) => t.portfolioId === pf.id && t.entity === e.id && t.period <= cutoff).slice(-3);
      if (recent.length) devShare.set(`${pf.id}|${e.id}`, sum(recent.map((t) => t.devShare)) / recent.length);
    }
  }
  const plannedTracking: TimeTracking[] = [...input.tracking.filter((t) => t.period <= cutoff)];
  for (const pf of igcsPortfolios()) {
    for (const p of horizon) {
      if (p < pf.devStart || p >= pf.availableForUse) continue;
      for (const e of ENTITIES) {
        const s = devShare.get(`${pf.id}|${e.id}`) ?? pf.devTimeShare ?? 0.7;
        plannedTracking.push({ portfolioId: pf.id, entity: e.id, period: p, devShare: s });
      }
    }
  }
  const asAllocated: AllocatedLine[] = [
    ...input.allocated.filter((a) => a.period <= cutoff),
    ...out.map((f) => ({
      entity: f.entity, currency: f.currency, account: f.account, costCenter: f.costCenter, portfolioId: f.portfolioId,
      period: f.period, originalLc: f.amountLc, allocatedVarianceLc: 0, finalLc: f.amountLc, finalUsd: f.amountUsd,
      rule: "proportional" as const, status: "auto" as const,
    })),
  ];
  const fxAvgAsOf = (ccy: string, p: Period) => input.fxAverage(ccy, p <= cutoff ? p : cutoff);
  const fxCloseAsOf = (ccy: string, p: Period) => input.fxClosing(ccy, p <= cutoff ? p : cutoff);
  // Impairments are not forecast: a version only knows the ones booked by its cutoff.
  const knownImpairments = IMPAIRMENTS.filter((i) => i.period <= cutoff);
  const assets = runAssets(asAllocated, input.hardware.filter((v) => v.availableForUse <= cutoff), plannedTracking, fxAvgAsOf, fxCloseAsOf, knownImpairments);
  for (const pl of assets.plPostings) {
    if (pl.period <= cutoff || pl.period > LAST_FORECAST) continue;
    out.push({
      version, scenario: "Base", entity: pl.entity, currency: pl.currency, account: pl.account, costCenter: pl.costCenter,
      portfolioId: pl.portfolioId, period: pl.period, method: "schedule", amountLc: pl.amountLc, amountUsd: pl.amountUsd,
    });
  }
  return { lines: out, assets };
}

/** Least-squares slope of y against 0..n-1. */
export function olsSlope(y: readonly number[]): number {
  const m = y.length;
  if (m < 2) return 0;
  const xMean = (m - 1) / 2;
  const yMean = sum(y) / m;
  let num = 0;
  let den = 0;
  y.forEach((v, i) => {
    num += (i - xMean) * (v - yMean);
    den += (i - xMean) ** 2;
  });
  return num / den;
}

const monthsBack = (p: Period, cutoff: Period) =>
  (Number(cutoff.slice(0, 4)) - Number(p.slice(0, 4))) * 12 + monthOf(cutoff) - monthOf(p);

function add(m: Map<string, Map<string, number>>, key: string, id: string, v: number) {
  const inner = m.get(key) ?? new Map<string, number>();
  inner.set(id, (inner.get(id) ?? 0) + v);
  m.set(key, inner);
}

function activeSplit(m: Map<string, number> | undefined, p: Period): [string, number][] | undefined {
  if (!m) return undefined;
  const active = [...m.entries()].filter(([id]) => {
    const pf = PORTFOLIOS.find((x) => x.id === id);
    return !pf || (p >= pf.activeFrom && (!pf.activeTo || p <= pf.activeTo));
  });
  return active.length ? active.sort(([a], [b]) => a.localeCompare(b)) : undefined;
}

/** Proportional split of integer cents; leftovers to the largest weight. */
function splitCents(total: Cents, weights: readonly number[]): Cents[] {
  const w = sum(weights);
  const parts = weights.map((x) => Math.round((total * x) / w));
  const rest = total - sum(parts);
  if (rest !== 0) {
    let big = 0;
    weights.forEach((x, i) => { if (x > (weights[big] ?? 0)) big = i; });
    parts[big] = (parts[big] ?? 0) + rest;
  }
  return parts;
}

/** Account-level series per entity (summed over cost centers), for the backtest. */
export function seriesForBacktest(sourceGl: readonly SourceLine[], cutoff: Period): Map<string, number[][]> {
  const hist = historySeries(sourceGl, cutoff);
  const byEntityAccount = new Map<string, number[]>();
  for (const [k, y] of hist) {
    const [entity, account] = k.split("|") as [string, string];
    const key = `${account}|${entity}`;
    const acc = byEntityAccount.get(key) ?? Array(y.length).fill(0);
    y.forEach((v, i) => (acc[i] += v));
    byEntityAccount.set(key, acc);
  }
  const out = new Map<string, number[][]>();
  for (const a of ACCOUNTS) out.set(a.code, []);
  for (const [k, y] of byEntityAccount) out.get(k.split("|")[0]!)?.push(y);
  return out;
}
