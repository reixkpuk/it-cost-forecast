/**
 * The AI Finance Manager assistant's output contract.
 *
 * Claude turns plain-language guidance into structured adjustments. Each adjustment maps onto one scenario
 * driver, so approved adjustments run through the same engine as any scenario. Claude never calculates
 * amounts: it only picks the driver, the dimensions, the months and the percent, count or amount the
 * Finance Manager stated. The app then checks every adjustment against the dimension tables.
 */
import { z } from "zod";
import { ACCOUNTS, COMPANY, ENTITIES, IT_FUNCTIONS, LAST_FORECAST, PORTFOLIOS } from "../engine/masterdata";
import { addMonths, type Period } from "../engine/period";
import { igcsProjects } from "../engine/assets";
import { validateDriver, type Driver } from "../engine/scenarios";

export const ADJUSTMENT_KINDS = [
  "hires", "salary_increase", "cloud_usage", "licence_price", "fx_rate", "overlay", "go_live_shift", "capitalization_rate",
] as const;

/** One adjustment, flat: every field is present and null when it does not apply (strict JSON output). */
export const AdjustmentSchema = z.object({
  kind: z.enum(ADJUSTMENT_KINDS),
  entity: z.string().nullable(),
  it_function: z.string().nullable(),
  account: z.string().nullable(),
  portfolio_id: z.string().nullable(),
  currency: z.string().nullable(),
  period_from: z.string().nullable(),
  period_to: z.string().nullable(),
  percent: z.number().nullable(),
  amount_usd: z.number().nullable(),
  count: z.number().int().nullable(),
  months: z.number().int().nullable(),
  reason: z.string(),
});

export const ProposalSchema = z.object({
  adjustments: z.array(AdjustmentSchema),
  /** Set when the guidance is ambiguous or cannot be expressed with the drivers; then adjustments may be empty. */
  clarification: z.string().nullable(),
});

export type Adjustment = z.infer<typeof AdjustmentSchema>;
export type Proposal = z.infer<typeof ProposalSchema>;

export interface CheckedAdjustment {
  adjustment: Adjustment;
  driver?: Driver;
  errors: string[];
}

const opt = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

/** Converts an adjustment to a driver and checks it against the dimensions and the forecast months. */
export function checkAdjustment(a: Adjustment, cutoff: Period): CheckedAdjustment {
  const errors: string[] = [];
  const need = <T>(name: string, v: T | null): T => {
    if (v === null) errors.push(`${a.kind} needs ${name}.`);
    return v as T;
  };
  let driver: Driver | undefined;
  const reason = a.reason;
  switch (a.kind) {
    case "hires":
      driver = { kind: "hires", entity: need("an entity", a.entity), itFunction: need("an IT function", a.it_function), count: need("a number of hires", a.count), from: need("a start month", a.period_from), to: opt(a.period_to), reason };
      break;
    case "salary_increase":
      driver = { kind: "salary_increase", entity: opt(a.entity), percent: need("a percent", a.percent), from: need("a start month", a.period_from), reason };
      break;
    case "cloud_usage":
    case "licence_price":
      driver = { kind: a.kind, entity: opt(a.entity), percent: need("a percent", a.percent), from: need("a start month", a.period_from), to: opt(a.period_to), reason };
      break;
    case "fx_rate":
      driver = { kind: "fx_rate", currency: need("a currency", a.currency), percent: need("a percent", a.percent), from: need("a start month", a.period_from), reason };
      break;
    case "overlay":
      driver = {
        kind: "overlay", account: opt(a.account), itFunction: opt(a.it_function), entity: opt(a.entity), portfolioId: opt(a.portfolio_id),
        percent: opt(a.percent), amountUsd: opt(a.amount_usd), from: need("a start month", a.period_from), to: opt(a.period_to), reason,
      };
      break;
    case "go_live_shift":
      driver = { kind: "go_live_shift", portfolioId: need("an IGCS project", a.portfolio_id), months: need("a number of months", a.months), reason };
      break;
    case "capitalization_rate":
      driver = { kind: "capitalization_rate", portfolioId: opt(a.portfolio_id), percent: need("a percent", a.percent), reason };
      break;
  }
  if (errors.length) return { adjustment: a, errors };
  errors.push(...validateDriver(driver!, cutoff));
  return { adjustment: a, driver: errors.length ? undefined : driver, errors };
}

/** The system prompt: the company's dimensions and the rules for turning guidance into adjustments. */
export function systemPrompt(cutoff: Period): string {
  const first = addMonths(cutoff, 1);
  const igcs = igcsProjects(cutoff);
  const list = (rows: string[]) => rows.map((r) => `- ${r}`).join("\n");
  return `You are the forecast assistant of the Finance Manager at ${COMPANY}, an imagined global company. You turn the Finance Manager's guidance about IT cost into structured forecast adjustments. The Finance Manager approves or rejects each one before anything changes.

The forecast runs from ${first} to ${LAST_FORECAST} (actuals are closed up to ${cutoff}). Amounts are in USD.

Entities (code, name, currency):
${list(ENTITIES.map((e) => `${e.id}: ${e.name}, ${e.currency}`))}

IT functions (code, name). A cost center is an entity and an IT function:
${list(IT_FUNCTIONS.map((f) => `${f.code}: ${f.name}`))}

Accounts (code, name):
${list(ACCOUNTS.map((a) => `${a.code}: ${a.name}`))}

Portfolios (id, name, type):
${list(PORTFOLIOS.filter((p) => p.id !== "UNALLOC").map((p) => `${p.id}: ${p.name}, ${p.type}`))}

IGCS projects (capitalized software) and their go-live months:
${list(igcs.map((p) => `${p.id}: ${p.name}, goes live ${p.availableForUse}${p.availableForUse <= cutoff ? " (already live)" : ""}`))}

Adjustment kinds:
- hires: new employees. entity, it_function, count, period_from and period_to (start dates are spread evenly over those months). The engine costs each hire like an average employee of that cost center.
- salary_increase: extra salary increase in percent from period_from, for one entity or all (entity null).
- cloud_usage: cloud usage volume change in percent (account 6400), from period_from, optionally to period_to.
- licence_price: software licence price change in percent (account 6300).
- fx_rate: a currency moves against USD in percent from period_from. +5 means the currency is 5% stronger.
- overlay: percent or amount_usd on any combination of account, it_function, entity and portfolio_id, from period_from to period_to. Use it for anything the other kinds do not cover. An amount_usd is spread evenly over the months.
- go_live_shift: move an IGCS project's go-live by months (positive = later). Only for projects not yet live.
- capitalization_rate: change the capitalized share of development cost in percent, for one IGCS project or all.

Rules:
- Use only the codes listed above. Months are YYYY-MM. A quarter is three months (Q2 2027 = 2027-04 to 2027-06), H2 is July to December.
- Never calculate or estimate amounts. Copy the percent, count, months or USD amount the Finance Manager gave. If the guidance needs an amount that was not given, ask for it in clarification.
- "Except" means: create one adjustment for each part that is included (for example one per IT function).
- Put a short reason on every adjustment, in the Finance Manager's words.
- If the guidance is ambiguous, cannot be expressed with these kinds, or is not about the IT cost forecast, return no adjustments and explain in clarification, in one or two sentences. Otherwise set clarification to null.
- Fields that do not apply to a kind are null.`;
}
