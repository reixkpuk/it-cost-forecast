/**
 * Risks and opportunities register: items FP&A tracks that are not in the forecast yet.
 * Each has a USD amount, a probability and an owner. Together they give a range around the outlook:
 * expected = outlook + risks x probability - opportunities x probability; worst case adds every open risk,
 * best case takes every open opportunity.
 */
import { toCents, type Cents } from "./money";
import { addMonths, periodRange, yearOf, type Period } from "./period";
import { ENTITIES, IT_FUNCTIONS, LAST_FORECAST } from "./masterdata";

export interface RiskItem {
  itemId: string;
  type: "risk" | "opportunity";
  title: string;
  itFunction: string;
  entity: string;
  periodFrom: Period;
  periodTo: Period;
  amountUsd: Cents;
  probability: number;
  owner: string;
  status: "open" | "closed" | "in_forecast";
  note: string;
}

export function parseRisks(rows: readonly Record<string, string>[], cutoff: Period): RiskItem[] {
  return rows.map((r) => {
    const item: RiskItem = {
      itemId: r.item_id!, type: r.type as RiskItem["type"], title: r.title!, itFunction: r.it_function!, entity: r.entity ?? "",
      periodFrom: r.period_from!, periodTo: r.period_to!, amountUsd: toCents(Number(r.amount_usd)), probability: Number(r.probability),
      owner: r.owner!, status: r.status as RiskItem["status"], note: r.note ?? "",
    };
    const errors: string[] = [];
    if (item.type !== "risk" && item.type !== "opportunity") errors.push(`type "${r.type}"`);
    if (!IT_FUNCTIONS.some((f) => f.code === item.itFunction)) errors.push(`IT function "${item.itFunction}"`);
    if (item.entity && !ENTITIES.some((e) => e.id === item.entity)) errors.push(`entity "${item.entity}"`);
    if (!(item.periodFrom > cutoff && item.periodTo <= LAST_FORECAST && item.periodFrom <= item.periodTo)) errors.push(`months ${item.periodFrom} to ${item.periodTo} (forecast is ${addMonths(cutoff, 1)} to ${LAST_FORECAST})`);
    if (!(item.amountUsd > 0)) errors.push(`amount ${r.amount_usd}`);
    if (!(item.probability >= 0 && item.probability <= 1)) errors.push(`probability ${r.probability}`);
    if (!["open", "closed", "in_forecast"].includes(item.status)) errors.push(`status "${r.status}"`);
    if (errors.length) throw new Error(`Risks and opportunities register, ${item.itemId}: invalid ${errors.join(", ")}`);
    return item;
  });
}

export interface RiskMonth {
  itemId: string;
  type: RiskItem["type"];
  itFunction: string;
  entity: string;
  period: Period;
  /** Cost effect if it happens: positive for a risk, negative for an opportunity. */
  amountUsd: Cents;
  /** Cost effect weighted by probability. */
  expectedUsd: Cents;
}

/** Each open item spread evenly over its months, with leftover cents in the last month. */
export function riskMonths(items: readonly RiskItem[]): RiskMonth[] {
  const out: RiskMonth[] = [];
  for (const it of items.filter((i) => i.status === "open")) {
    const months = periodRange(it.periodFrom, it.periodTo);
    const sign = it.type === "risk" ? 1 : -1;
    const expected = Math.round(it.amountUsd * it.probability);
    let restA = it.amountUsd;
    let restE = expected;
    months.forEach((p, i) => {
      const last = i === months.length - 1;
      const a = last ? restA : Math.round(it.amountUsd / months.length);
      const e = last ? restE : Math.round(expected / months.length);
      restA -= a;
      restE -= e;
      out.push({ itemId: it.itemId, type: it.type, itFunction: it.itFunction, entity: it.entity, period: p, amountUsd: sign * a, expectedUsd: sign * e });
    });
  }
  return out;
}

export interface OutlookRange {
  year: number;
  risksUsd: Cents;
  opportunitiesUsd: Cents;
  /** Net expected cost effect: risks x probability less opportunities x probability. */
  netExpectedUsd: Cents;
}

export function outlookRange(months: readonly RiskMonth[], year: number): OutlookRange {
  const inYear = months.filter((m) => yearOf(m.period) === year);
  const total = (f: (m: RiskMonth) => number) => inYear.reduce((s, m) => s + f(m), 0);
  return {
    year,
    risksUsd: total((m) => (m.type === "risk" ? m.amountUsd : 0)),
    opportunitiesUsd: -total((m) => (m.type === "opportunity" ? m.amountUsd : 0)),
    netExpectedUsd: total((m) => m.expectedUsd),
  };
}
