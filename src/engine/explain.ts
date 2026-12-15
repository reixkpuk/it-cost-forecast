/**
 * "Explain this forecast": the facts an explanation may use, a prepared explanation built from them, and the
 * control that checks any explanation (prepared or written by Claude) against them.
 *
 * The engine calculates every figure; an explanation only puts them into words. Each point cites the facts it
 * uses, and every dollar or percent figure in its text must be one of those facts, written the same way. An
 * explanation that brings in a figure of its own is rejected, so no number on screen comes from the model.
 */
import type { Cents } from "./money";
import type { Method } from "./forecast";
import type { Headline, VarianceRow } from "./executive";
import { MATERIALITY } from "./executive";

export interface Fact {
  id: string;
  label: string;
  /** Exactly as an explanation must write it, e.g. "$335.2M", "+5.8%", "Nov 2026". */
  value: string;
}

export interface ExplainPoint {
  text: string;
  fact_ids: string[];
}

export interface Explanation {
  headline: ExplainPoint;
  points: ExplainPoint[];
  /** A limitation in words; it may not contain figures. */
  caveat: string | null;
}

/** $335.2M (no sign). */
export const usdText = (c: Cents) => `$${(Math.abs(c) / 1e8).toFixed(1)}M`;
/** +$18.5M / -$12.0M. */
export const signedUsdText = (c: Cents) => {
  const s = usdText(c);
  return s === "$0.0M" ? s : `${c > 0 ? "+" : "-"}${s}`;
};
/** +5.8% / -1.2%. */
export const pctText = (x: number) => {
  const s = `${Math.abs(x * 100).toFixed(1)}%`;
  return s === "0.0%" ? s : `${x > 0 ? "+" : "-"}${s}`;
};

const METHOD_WORDS: Record<Method, string> = {
  driver: "a driver model (volumes times unit cost)",
  schedule: "the asset register schedule",
  run_rate: "the run rate",
  linear_trend: "a linear trend",
  seasonal_naive_growth: "a seasonal pattern with growth",
};

export interface ExplainInput {
  year: number;
  cutoffLabel: string;
  version: string;
  headline: Headline;
  /** Variance by account, any order. */
  byAccount: readonly VarianceRow[];
  /** Variance by IT function, any order. */
  byFunction: readonly VarianceRow[];
  methods: Record<string, Method>;
}

/** The facts for one year: headline figures, every material account and the largest IT functions. */
export function explainFacts(x: ExplainInput): Fact[] {
  const h = x.headline;
  const facts: Fact[] = [
    { id: "year", label: "Year", value: `FY${x.year}` },
    { id: "version", label: "Forecast of record", value: x.version },
    { id: "cutoff", label: "Actuals closed to", value: x.cutoffLabel },
    { id: "outlook", label: `Full-year outlook FY${x.year} (gross IT cost)`, value: usdText(h.outlook) },
    { id: "budget", label: `Budget FY${x.year}`, value: usdText(h.budget) },
    { id: "variance", label: "Outlook vs budget (positive = overspend)", value: signedUsdText(h.variance) },
    { id: "variance_pct", label: "Outlook vs budget, percent", value: pctText(h.variancePct) },
    { id: "actual", label: "Actual cost booked in the year", value: usdText(h.actual) },
    { id: "forecast", label: "Forecast cost in the rest of the year", value: usdText(h.forecast) },
    { id: "prior_outlook", label: `FY${x.year - 1} outlook`, value: usdText(h.priorYearOutlook) },
    { id: "growth", label: `Growth on FY${x.year - 1}`, value: pctText(h.growth) },
    { id: "budget_growth", label: `Growth the budget allowed on FY${x.year - 1}`, value: pctText(h.budgetGrowth) },
    { id: "levers", label: "Savings levers scenario (negative = saves cost)", value: signedUsdText(h.levers) },
    { id: "ro", label: "Risks and opportunities, net expected (positive = cost up)", value: signedUsdText(h.netExpectedRo) },
    { id: "remaining_gap", label: "Gap still open after levers and risks", value: signedUsdText(h.remainingGap) },
    { id: "materiality", label: "Materiality threshold", value: `${(MATERIALITY.share * 100).toFixed(0)}% and ${`$${(MATERIALITY.usd / 1e8).toFixed(2)}M`}` },
  ];
  if (h.p10 !== null && h.p90 !== null) {
    facts.push(
      { id: "p10", label: "P10 of the outlook (backtest, monthly bands added up)", value: usdText(h.p10) },
      { id: "p90", label: "P90 of the outlook (backtest, monthly bands added up)", value: usdText(h.p90) },
    );
  }
  const accounts = [...x.byAccount].filter((r) => r.material).sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance));
  for (const r of accounts) {
    const id = `acct_${r.key}`;
    const nm = r.label.replace(/^\d+ /, "");
    facts.push(
      { id: `${id}_name`, label: `Account ${r.key}`, value: r.label.replace(/^\d+ /, "") },
      { id: `${id}_variance`, label: `${nm}: outlook vs budget`, value: signedUsdText(r.variance) },
      { id: `${id}_outlook`, label: `${nm}: outlook`, value: usdText(r.outlook) },
      { id: `${id}_budget`, label: `${nm}: budget`, value: usdText(r.budget) },
    );
    if (h.variance !== 0) facts.push({ id: `${id}_share`, label: `${nm}: share of the gap`, value: `${Math.round((r.variance / h.variance) * 100)}%` });
    const m = x.methods[r.key];
    if (m) facts.push({ id: `${id}_method`, label: `${nm}: method`, value: METHOD_WORDS[m] });
  }
  const fns = [...x.byFunction].sort((a, b) => b.variance - a.variance).slice(0, 3);
  for (const r of fns) {
    facts.push(
      { id: `fn_${r.key}_name`, label: `IT function ${r.key}`, value: r.label.replace(/^\d+ /, "") },
      { id: `fn_${r.key}_variance`, label: `${r.label}: outlook vs budget`, value: signedUsdText(r.variance) },
    );
  }
  return facts;
}

/** Dollar and percent figures in a text, without their sign (the sign is carried by words such as "above"). */
export function figuresIn(text: string): string[] {
  return [...text.matchAll(/\$\d[\d,]*(?:\.\d+)?M|\d+(?:\.\d+)?%/g)].map((m) => m[0]);
}

const unsigned = (v: string) => v.replace(/^[+\-−]/, "");
const millionsOf = (v: string) => Number(v.replace(/[^0-9.]/g, ""));

/**
 * Checks an explanation against the facts: every cited id exists, every point cites at least one fact, and every
 * figure in the text is one of the cited facts' figures. Returns the problems, empty when it passes.
 */
export function checkExplanation(e: Explanation, facts: readonly Fact[]): string[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const problems: string[] = [];
  const check = (p: ExplainPoint, where: string) => {
    if (p.fact_ids.length === 0) problems.push(`${where} cites no fact.`);
    const allowed = new Set<string>();
    for (const id of p.fact_ids) {
      const f = byId.get(id);
      if (!f) problems.push(`${where} cites an unknown fact "${id}".`);
      else for (const v of figuresIn(f.value)) allowed.add(unsigned(v));
    }
    for (const v of figuresIn(p.text)) if (!allowed.has(v)) problems.push(`${where} uses ${v}, which is not one of its cited facts.`);
  };
  check(e.headline, "The headline");
  e.points.forEach((p, i) => check(p, `Point ${i + 1}`));
  if (e.caveat && figuresIn(e.caveat).length) problems.push("The caveat may not contain figures.");
  if (e.points.length === 0) problems.push("The explanation has no points.");
  return problems;
}

/** A prepared explanation from the facts alone, for demo mode (no API key). It passes checkExplanation. */
export function preparedExplanation(facts: readonly Fact[]): Explanation {
  const f = new Map(facts.map((x) => [x.id, x.value]));
  const v = (id: string) => f.get(id)!;
  const over = !v("variance").startsWith("-");
  const dir = over ? "above" : "below";
  const accounts = facts.filter((x) => /^acct_\d+_name$/.test(x.id)).map((x) => x.id.slice(5, -5));
  const points: ExplainPoint[] = [];

  const booked = v("actual") !== "$0.0M";
  points.push({
    text: `Cost grows ${unsigned(v("growth"))} on the prior year's ${v("prior_outlook")}, while the budget allowed ${unsigned(v("budget_growth"))}. `
      + (booked ? `${v("actual")} is already booked to ${v("cutoff")}; the other ${v("forecast")} is forecast.` : `Actuals are closed to ${v("cutoff")}, so the whole year is forecast.`),
    fact_ids: booked ? ["growth", "prior_outlook", "budget_growth", "actual", "cutoff", "forecast"] : ["growth", "prior_outlook", "budget_growth", "cutoff"],
  });
  for (const a of accounts.slice(0, 3)) {
    const id = `acct_${a}`;
    const ids = [`${id}_name`, `${id}_variance`, `${id}_outlook`, `${id}_budget`];
    let text = `${v(`${id}_name`)} is ${unsigned(v(`${id}_variance`))} ${v(`${id}_variance`).startsWith("-") ? "below" : "above"} budget (${v(`${id}_outlook`)} against ${v(`${id}_budget`)})`;
    if (f.has(`${id}_share`)) {
      text += `, ${v(`${id}_share`)} of the gap`;
      ids.push(`${id}_share`);
    }
    if (f.has(`${id}_method`)) {
      text += `; forecast by ${v(`${id}_method`)}`;
      ids.push(`${id}_method`);
    }
    points.push({ text: `${text}.`, fact_ids: ids });
  }
  if (accounts.length === 0) points.push({ text: `No account is above materiality (${v("materiality")}).`, fact_ids: ["materiality"] });
  if (f.has("p10") && f.has("p90")) {
    const budget = millionsOf(v("budget"));
    const outside = over ? millionsOf(v("p10")) > budget : millionsOf(v("p90")) < budget;
    points.push({
      text: `The backtest puts the outlook between ${v("p10")} (P10) and ${v("p90")} (P90). `
        + (outside ? `Even the ${over ? "low" : "high"} end is ${dir} the budget of ${v("budget")}, so the ${over ? "overspend" : "headroom"} is not forecast noise.` : `The budget of ${v("budget")} is inside that range, so the variance could still close on its own.`),
      fact_ids: ["p10", "p90", "budget"],
    });
  }
  const levers = v("levers");
  const ro = v("ro");
  const gap = v("remaining_gap");
  const gapWords = `${unsigned(gap)} ${gap.startsWith("-") ? "of headroom" : "still open"}`;
  if (levers === "$0.0M" && ro === "$0.0M") {
    points.push({ text: `No savings lever or register item falls in ${v("year")}, so ${unsigned(gap)} ${gap.startsWith("-") ? "of headroom remains" : "stays open"}.`, fact_ids: ["year", "remaining_gap"] });
  } else {
    const effect = (x: string, what: string) => (x === "$0.0M" ? `${what} change nothing` : `${what} ${x.startsWith("-") ? "save" : "add"} ${unsigned(x)}`);
    points.push({
      text: `${effect(levers, "The savings levers would")} and ${effect(ro, "the risks and opportunities register is expected to")}, leaving ${gapWords}.`,
      fact_ids: ["levers", "ro", "remaining_gap"],
    });
  }

  return {
    headline: {
      text: `The ${v("year")} outlook for IT cost is ${v("outlook")}, ${unsigned(v("variance"))} (${unsigned(v("variance_pct"))}) ${dir} the budget of ${v("budget")}.`,
      fact_ids: ["year", "outlook", "variance", "variance_pct", "budget"],
    },
    points,
    caveat: "Prepared from the engine's figures. The levers and the register may overlap, so the open gap is indicative.",
  };
}
