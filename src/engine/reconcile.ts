/**
 * Reconciliation of the portfolio GL to the source GL.
 *
 * The source GL is the truth. For every key (entity x account x cost center x month) the portfolio
 * lines are scaled so they add up to the source amount, each portfolio absorbing the variance in
 * proportion to its share:   final_i = P_i + (S - sum(P)) * P_i / sum(P)
 *
 * Whatever cannot be allocated safely is parked on the UNALLOC portfolio, so the allocated total
 * always equals the source GL to the cent, in local currency and in USD.
 */
import { sum, toUsd, type Cents } from "./money";
import { addMonths, type Period } from "./period";
import type {
  AllocatedLine,
  AllocationRule,
  AllocationStatus,
  ControlTotal,
  PortfolioLine,
  ReconException,
  SourceLine,
} from "./types";

export const UNALLOCATED = "UNALLOC";

export interface ReconcileOptions {
  /** Portfolio GL account code -> source GL account code. */
  mapAccount: ReadonlyMap<string, string>;
  /** Portfolio GL cost center code -> source GL cost center code. */
  mapCostCenter: ReadonlyMap<string, string>;
  /** Average rate (local currency per USD) for a currency and month. */
  fxAverage: (currency: string, period: Period) => number;
  /** Keys FP&A approved for allocation above tolerance, as keyOf() strings. */
  approvals?: ReadonlySet<string>;
  /** A key needs review when |variance| > pct x |S| AND |variance| > usd threshold. */
  tolerancePct?: number;
  toleranceUsd?: Cents;
  /** Lines "nearly cancel" when |sum(P)| < ratio x sum(|P|). */
  nearCancelRatio?: number;
  /** Months of history used to split a source amount that has no portfolio lines. */
  historyMonths?: number;
}

export interface ReconcileResult {
  allocated: AllocatedLine[];
  exceptions: ReconException[];
  controls: ControlTotal[];
}

export const keyOf = (l: { entity: string; account: string; costCenter: string; period: Period }) =>
  `${l.entity}|${l.account}|${l.costCenter}|${l.period}`;

const withPeriod = (key: string, period: Period) => key.replace(/\|[^|]+$/, `|${period}`);
const periodOfKey = (key: string): Period => key.slice(key.lastIndexOf("|") + 1);

/**
 * Split `total` cents across lines in proportion to `weights` (any sign, non-zero sum).
 * Rounding leftovers go to the line with the largest absolute weight, so the parts always sum to `total`.
 */
export function splitProportionally(total: Cents, weights: readonly number[]): Cents[] {
  const w = sum(weights);
  if (weights.length === 0) throw new Error("No weights to split by");
  if (w === 0) throw new Error("Weights sum to zero");
  const parts = weights.map((x) => Math.round((total * x) / w));
  const leftover = total - sum(parts);
  if (leftover !== 0) {
    let big = 0;
    weights.forEach((x, i) => {
      if (Math.abs(x) > Math.abs(weights[big] ?? 0)) big = i;
    });
    parts[big] = (parts[big] ?? 0) + leftover;
  }
  return parts;
}

interface Group {
  key: string;
  entity: string;
  currency: string;
  account: string;
  costCenter: string;
  period: Period;
}

/**
 * The reconciliation as it stood at a month-end close: only lines posted up to the cutoff are known.
 * A locked forecast version uses this, so lines booked after its close (for example a late timing
 * difference) can never change it.
 */
export function reconcileAsOf(
  source: readonly SourceLine[],
  portfolio: readonly PortfolioLine[],
  cutoff: Period,
  opts: ReconcileOptions,
): ReconcileResult {
  return reconcile(source.filter((s) => s.period <= cutoff), portfolio.filter((l) => l.period <= cutoff), opts);
}

export function reconcile(
  source: readonly SourceLine[],
  portfolio: readonly PortfolioLine[],
  opts: ReconcileOptions,
): ReconcileResult {
  const tolPct = opts.tolerancePct ?? 0.05;
  const tolUsd = opts.toleranceUsd ?? 100_000; // 1,000.00 USD in cents
  const nearCancel = opts.nearCancelRatio ?? 0.1;
  const historyMonths = opts.historyMonths ?? 3;
  const approvals = opts.approvals ?? new Set<string>();
  const exceptions: ReconException[] = [];

  // 1. Aggregate the source GL per key.
  const sourceByKey = new Map<string, Group & { amountLc: Cents }>();
  for (const s of source) {
    const key = keyOf(s);
    const g = sourceByKey.get(key);
    if (g) g.amountLc += s.amountLc;
    else sourceByKey.set(key, { key, ...s });
  }

  // 2. Map portfolio codes to source codes and aggregate per key and portfolio.
  const portByKey = new Map<string, Map<string, Cents>>();
  const portMeta = new Map<string, Group>();
  for (const p of portfolio) {
    const account = opts.mapAccount.get(p.account);
    const costCenter = opts.mapCostCenter.get(p.costCenter);
    if (!account || !costCenter) {
      exceptions.push({
        entity: p.entity, account: p.account, costCenter: p.costCenter, period: p.period,
        issue: "unmapped_code", sourceLc: 0, portfolioLc: p.amountLc, varianceLc: 0, varianceUsd: 0,
        status: "info", note: `No mapping for account ${p.account} / cost center ${p.costCenter}`,
      });
      continue;
    }
    const mapped = { ...p, account, costCenter };
    const key = keyOf(mapped);
    if (!portMeta.has(key)) portMeta.set(key, { key, ...mapped });
    const lines = portByKey.get(key) ?? new Map<string, Cents>();
    lines.set(p.portfolioId, (lines.get(p.portfolioId) ?? 0) + p.amountLc);
    portByKey.set(key, lines);
  }

  // 3. Portfolio lines with no source amount: a timing difference if the source booked the same key
  //    in the month before or after (and that month has no portfolio lines); otherwise remove them.
  for (const [key, lines] of [...portByKey.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (sourceByKey.has(key)) continue;
    const meta = portMeta.get(key)!;
    const total = sum([...lines.values()]);
    const target = [addMonths(meta.period, -1), addMonths(meta.period, 1)]
      .map((p) => withPeriod(key, p))
      .find((k) => sourceByKey.has(k) && !portByKey.has(k));
    portByKey.delete(key);
    if (target) {
      portByKey.set(target, lines);
      exceptions.push({
        entity: meta.entity, account: meta.account, costCenter: meta.costCenter, period: meta.period,
        issue: "timing_moved", sourceLc: 0, portfolioLc: total, varianceLc: 0, varianceUsd: 0,
        status: "info", note: `Portfolio lines moved to ${periodOfKey(target)}, where the source booked them`,
      });
    } else {
      exceptions.push({
        entity: meta.entity, account: meta.account, costCenter: meta.costCenter, period: meta.period,
        issue: "removed_no_source", sourceLc: 0, portfolioLc: total, varianceLc: -total,
        varianceUsd: toUsd(-total, opts.fxAverage(meta.currency, meta.period)),
        status: "info", note: "No source amount in this or adjacent months; lines removed",
      });
    }
  }

  // 4. Allocate each source key, oldest month first (so history is available for empty keys).
  const allocated: AllocatedLine[] = [];
  const history = new Map<string, Map<string, Cents>>(); // entity|account|cc|period -> portfolio -> final
  const historyCc = new Map<string, Map<string, Cents>>(); // entity|cc|period -> portfolio -> final

  const keys = [...sourceByKey.values()].sort(
    (a, b) => a.period.localeCompare(b.period) || a.key.localeCompare(b.key),
  );

  for (const g of keys) {
    const S = g.amountLc;
    const rate = opts.fxAverage(g.currency, g.period);
    const lines = [...(portByKey.get(g.key) ?? new Map<string, Cents>()).entries()].filter(([, v]) => v !== 0);
    const P = lines.map(([, v]) => v);
    const sumP = sum(P);
    const sumAbs = sum(P.map(Math.abs));
    const out: { portfolioId: string; originalLc: Cents; finalLc: Cents }[] = [];
    let rule: AllocationRule;
    let status: AllocationStatus;

    const exception = (issue: ReconException["issue"], st: ReconException["status"], note: string) =>
      exceptions.push({
        entity: g.entity, account: g.account, costCenter: g.costCenter, period: g.period, issue,
        sourceLc: S, portfolioLc: sumP, varianceLc: S - sumP, varianceUsd: toUsd(S - sumP, rate),
        status: st, note,
      });
    const keepLinesAndPark = () => {
      lines.forEach(([id, v]) => out.push({ portfolioId: id, originalLc: v, finalLc: v }));
      if (S - sumP !== 0) out.push({ portfolioId: UNALLOCATED, originalLc: 0, finalLc: S - sumP });
    };

    if (S === 0 && lines.length === 0) continue;

    if (lines.length === 0) {
      // Source amount, no portfolio lines: use the recent split of the same key, then of the cost center.
      const split =
        recentSplit(history, `${g.entity}|${g.account}|${g.costCenter}`, g.period, historyMonths) ??
        recentSplit(historyCc, `${g.entity}|${g.costCenter}`, g.period, historyMonths);
      if (split) {
        const parts = splitProportionally(S, split.map(([, v]) => v));
        split.forEach(([id], i) => out.push({ portfolioId: id, originalLc: 0, finalLc: parts[i] ?? 0 }));
        rule = "historical_split";
        status = "auto";
        exception("no_portfolio_lines", "auto", `Split by the last ${historyMonths} months of portfolio shares`);
      } else {
        out.push({ portfolioId: UNALLOCATED, originalLc: 0, finalLc: S });
        rule = "unallocated";
        status = "not_allocated";
        exception("no_portfolio_lines", "not_allocated", "No history to split by; booked to Unallocated");
      }
    } else if (S !== 0 && sumP !== 0 && Math.sign(S) !== Math.sign(sumP)) {
      keepLinesAndPark();
      rule = "opposite_sign";
      status = "not_allocated";
      exception("opposite_sign", "not_allocated", "Source and portfolio totals have opposite signs");
    } else if (Math.abs(sumP) < nearCancel * sumAbs) {
      keepLinesAndPark();
      rule = "near_cancel";
      status = "not_allocated";
      exception("near_cancel", "not_allocated", "Portfolio lines nearly cancel out; scaling would explode");
    } else {
      const variance = S - sumP;
      const needsReview = Math.abs(variance) > tolPct * Math.abs(S) && Math.abs(toUsd(variance, rate)) > tolUsd;
      if (!needsReview || approvals.has(g.key)) {
        const parts = splitProportionally(S, P);
        lines.forEach(([id, v], i) => out.push({ portfolioId: id, originalLc: v, finalLc: parts[i] ?? 0 }));
        rule = "proportional";
        status = needsReview ? "approved" : "auto";
        if (needsReview) exception("above_tolerance", "approved", "Above tolerance; allocated after FP&A approval");
      } else {
        keepLinesAndPark();
        rule = "pending_review";
        status = "pending_review";
        exception("above_tolerance", "pending_review", "Above tolerance; variance parked on Unallocated until FP&A approves");
      }
    }

    // 5. Translate to USD; the USD lines must also tie to the source translated at the same rate.
    const usd = out.map((l) => toUsd(l.finalLc, rate));
    const diff = toUsd(S, rate) - sum(usd);
    if (diff !== 0) {
      let big = 0;
      out.forEach((l, i) => {
        if (Math.abs(l.finalLc) > Math.abs(out[big]?.finalLc ?? 0)) big = i;
      });
      usd[big] = (usd[big] ?? 0) + diff;
    }

    out.forEach((l, i) => {
      allocated.push({
        entity: g.entity, currency: g.currency, account: g.account, costCenter: g.costCenter,
        portfolioId: l.portfolioId, period: g.period, originalLc: l.originalLc,
        allocatedVarianceLc: l.finalLc - l.originalLc, finalLc: l.finalLc, finalUsd: usd[i] ?? 0,
        rule, status,
      });
      if (l.portfolioId !== UNALLOCATED) {
        addTo(history, `${g.entity}|${g.account}|${g.costCenter}|${g.period}`, l.portfolioId, l.finalLc);
        addTo(historyCc, `${g.entity}|${g.costCenter}|${g.period}`, l.portfolioId, l.finalLc);
      }
    });
  }

  return { allocated, exceptions, controls: controlTotals([...sourceByKey.values()], allocated, opts.fxAverage) };
}

function addTo(m: Map<string, Map<string, Cents>>, key: string, id: string, v: Cents) {
  const inner = m.get(key) ?? new Map<string, Cents>();
  inner.set(id, (inner.get(id) ?? 0) + v);
  m.set(key, inner);
}

/** Portfolio shares over the previous `months` months, or undefined when there is no usable history. */
function recentSplit(
  m: Map<string, Map<string, Cents>>,
  prefix: string,
  period: Period,
  months: number,
): [string, number][] | undefined {
  const acc = new Map<string, number>();
  for (let i = 1; i <= months; i++) {
    for (const [id, v] of m.get(`${prefix}|${addMonths(period, -i)}`) ?? []) acc.set(id, (acc.get(id) ?? 0) + v);
  }
  const entries = [...acc.entries()].filter(([, v]) => v > 0);
  return entries.length > 0 ? entries.sort(([a], [b]) => a.localeCompare(b)) : undefined;
}

function controlTotals(
  source: readonly (Group & { amountLc: Cents })[],
  allocated: readonly AllocatedLine[],
  fxAverage: (currency: string, period: Period) => number,
): ControlTotal[] {
  const totals = new Map<string, ControlTotal>();
  const get = (entity: string, period: Period) => {
    const k = `${entity}|${period}`;
    let t = totals.get(k);
    if (!t) totals.set(k, (t = { entity, period, sourceUsd: 0, allocatedUsd: 0, differenceUsd: 0 }));
    return t;
  };
  for (const s of source) get(s.entity, s.period).sourceUsd += toUsd(s.amountLc, fxAverage(s.currency, s.period));
  for (const a of allocated) get(a.entity, a.period).allocatedUsd += a.finalUsd;
  const out = [...totals.values()].sort((a, b) => a.entity.localeCompare(b.entity) || a.period.localeCompare(b.period));
  out.forEach((t) => (t.differenceUsd = t.sourceUsd - t.allocatedUsd));
  return out;
}
