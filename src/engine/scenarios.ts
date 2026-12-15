/**
 * Milestone 2: scenarios.
 *
 * A scenario is the base forecast plus a list of named driver changes. The same drivers are what the
 * AI assistant proposes, so a Finance Manager instruction and a hand-built scenario run through one engine.
 *
 * Drivers change the gross cost lines (in local currency), the IGCS project dates or capitalization, or
 * the exchange rates. After each driver the IGCS step runs again, so every driver's effect on EBITDA and
 * EBIT is measured on its own: that is the bridge from the base to the scenario.
 */
import { sum, toUsd, type Cents } from "./money";
import { addMonths, periodRange, yearOf, type Period } from "./period";
import { ACCOUNTS, ENTITIES, IT_FUNCTIONS, LAST_FORECAST, PORTFOLIOS, costCenterCode } from "./masterdata";
import { igcsProjects, type IgcsPortfolio } from "./assets";
import {
  ASSUMPTIONS, withIgcs, type ForecastLine, type GrossForecast, type VersionInput, type VersionResult,
} from "./forecast";
import { UNALLOCATED } from "./reconcile";

export type Driver =
  /** New hires in one entity and IT function; start dates spread evenly from `from` to `to`. */
  | { kind: "hires"; entity: string; itFunction: string; count: number; from: Period; to?: Period; reason?: string }
  /** Extra salary increase (payroll and on-costs) from a month. */
  | { kind: "salary_increase"; entity?: string; percent: number; from: Period; reason?: string }
  /** Cloud usage volume change (cloud hosting). */
  | { kind: "cloud_usage"; entity?: string; percent: number; from: Period; to?: Period; reason?: string }
  /** Licence price change (software licences). */
  | { kind: "licence_price"; entity?: string; percent: number; from: Period; to?: Period; reason?: string }
  /** Local currency moves against USD; +5 means the currency is 5% stronger, so its USD cost rises. */
  | { kind: "fx_rate"; currency: string; percent: number; from: Period; reason?: string }
  /** Percentage or USD amount on any account, IT function, entity or portfolio (amounts spread evenly by month). */
  | {
    kind: "overlay"; account?: string; itFunction?: string; entity?: string; portfolioId?: string;
    percent?: number; amountUsd?: number; from: Period; to?: Period; reason?: string;
  }
  /** Move an IGCS project's go-live (available-for-use) date by a number of months. */
  | { kind: "go_live_shift"; portfolioId: string; months: number; reason?: string }
  /** Change the capitalized share of development cost (all IGCS projects, or one). */
  | { kind: "capitalization_rate"; portfolioId?: string; percent: number; reason?: string };

export interface Scenario {
  id: string;
  name: string;
  description: string;
  drivers: Driver[];
}

/**
 * Effect of one driver (or the whole scenario) by year, in USD cents. Positive = profit goes up.
 * Years after the forecast horizon carry only the IGCS amortization effect (EBIT).
 */
export interface BridgeStep {
  step: number;
  label: string;
  driver?: Driver;
  ebitdaEffectUsd: Record<number, Cents>;
  ebitEffectUsd: Record<number, Cents>;
}

export interface ScenarioResult extends VersionResult {
  scenario: Scenario;
  bridge: BridgeStep[];
}

/** Accounts that sit below EBITDA: IGCS amortization and impairment (hardware depreciation 6800 too). */
export const BELOW_EBITDA: ReadonlySet<string> = new Set(["6800", "6810", "6820"]);

/**
 * IT cost charged to EBITDA and to EBIT, by year, in USD cents. With an asset run, EBIT also gets the IGCS
 * amortization outlook after the forecast horizon, so a go-live change shows its later amortization too.
 */
export function costByYear(lines: readonly ForecastLine[], result?: VersionResult): { ebitda: Record<number, Cents>; ebit: Record<number, Cents> } {
  const ebitda: Record<number, Cents> = {};
  const ebit: Record<number, Cents> = {};
  for (const l of lines) {
    const y = yearOf(l.period);
    ebit[y] = (ebit[y] ?? 0) + l.amountUsd;
    if (!BELOW_EBITDA.has(l.account)) ebitda[y] = (ebitda[y] ?? 0) + l.amountUsd;
  }
  for (const pl of result?.assets.plPostings ?? []) {
    if (pl.period <= LAST_FORECAST || pl.account === "6900") continue;
    const y = yearOf(pl.period);
    ebit[y] = (ebit[y] ?? 0) + pl.amountUsd;
  }
  return { ebitda, ebit };
}

// ---------------------------------------------------------------------------------------------
// Validation: every driver is checked against the dimensions before anything is calculated
// ---------------------------------------------------------------------------------------------

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function describeDriver(d: Driver): string {
  const pct = (x: number) => `${x > 0 ? "+" : ""}${x}%`;
  const range = (from: Period, to?: Period) => (to ? `${from} to ${to}` : `from ${from}`);
  const where = (...xs: (string | undefined)[]) => xs.filter(Boolean).join(" ") || "all entities";
  switch (d.kind) {
    case "hires": return `${d.count} hires in ${d.entity} ${d.itFunction}, starting ${range(d.from, d.to)}`;
    case "salary_increase": return `Salaries ${pct(d.percent)} in ${where(d.entity)} ${range(d.from)}`;
    case "cloud_usage": return `Cloud usage ${pct(d.percent)} in ${where(d.entity)} ${range(d.from, d.to)}`;
    case "licence_price": return `Licence prices ${pct(d.percent)} in ${where(d.entity)} ${range(d.from, d.to)}`;
    case "fx_rate": return `${d.currency} ${pct(d.percent)} against USD ${range(d.from)}`;
    case "overlay": {
      const target = [d.account && `account ${d.account}`, d.itFunction, d.entity, d.portfolioId].filter(Boolean).join(", ") || "all IT cost";
      const size = d.percent !== undefined ? pct(d.percent) : `${(d.amountUsd ?? 0).toLocaleString("en-US")} USD`;
      return `${size} on ${target}, ${range(d.from, d.to)}`;
    }
    case "go_live_shift": return `${d.portfolioId} go-live ${d.months > 0 ? "later" : "earlier"} by ${Math.abs(d.months)} months`;
    case "capitalization_rate": return `Capitalized share ${pct(d.percent)} on ${d.portfolioId ?? "all IGCS projects"}`;
  }
}

/** Returns the problems with a driver; an empty list means it can be applied to a forecast with this cutoff. */
export function validateDriver(d: Driver, cutoff: Period, igcs: readonly IgcsPortfolio[] = igcsProjects(cutoff)): string[] {
  const errors: string[] = [];
  const first = addMonths(cutoff, 1);
  const entity = (e?: string) => { if (e !== undefined && !ENTITIES.some((x) => x.id === e)) errors.push(`Unknown entity "${e}". Use one of ${ENTITIES.map((x) => x.id).join(", ")}.`); };
  const fn = (f?: string) => { if (f !== undefined && !IT_FUNCTIONS.some((x) => x.code === f)) errors.push(`Unknown IT function "${f}". Use one of ${IT_FUNCTIONS.map((x) => x.code).join(", ")}.`); };
  const period = (name: string, p?: Period) => {
    if (p === undefined) return;
    if (!PERIOD_RE.test(p)) errors.push(`${name} "${p}" is not a month (YYYY-MM).`);
    else if (p < first || p > LAST_FORECAST) errors.push(`${name} ${p} is outside the forecast (${first} to ${LAST_FORECAST}).`);
  };
  const range = (from: Period, to?: Period) => { period("Start month", from); period("End month", to); if (to && to < from) errors.push(`End month ${to} is before start month ${from}.`); };
  const percent = (x: number, min = -100, max = 200) => {
    if (!Number.isFinite(x)) errors.push("Percent is empty.");
    else if (x < min || x > max) errors.push(`Percent ${x} is outside ${min} to ${max}.`);
  };

  switch (d.kind) {
    case "hires":
      entity(d.entity); fn(d.itFunction); range(d.from, d.to);
      if (!Number.isInteger(d.count) || d.count < 1 || d.count > 500) errors.push(`Number of hires ${Number.isFinite(d.count) ? `${d.count} ` : ""}must be a whole number from 1 to 500.`);
      break;
    case "salary_increase":
      entity(d.entity); period("Start month", d.from); percent(d.percent, -20, 30);
      break;
    case "cloud_usage":
    case "licence_price":
      entity(d.entity); range(d.from, d.to); percent(d.percent);
      break;
    case "fx_rate":
      if (!ENTITIES.some((e) => e.currency === d.currency && e.currency !== "USD")) errors.push(`Unknown currency "${d.currency}". Use one of ${ENTITIES.filter((e) => e.currency !== "USD").map((e) => e.currency).join(", ")}.`);
      period("Start month", d.from); percent(d.percent, -50, 50);
      break;
    case "overlay":
      entity(d.entity); fn(d.itFunction); range(d.from, d.to);
      if (d.account !== undefined && !ACCOUNTS.some((a) => a.code === d.account)) errors.push(`Unknown account "${d.account}". Use one of ${ACCOUNTS.map((a) => a.code).join(", ")}.`);
      if (d.portfolioId !== undefined && !PORTFOLIOS.some((p) => p.id === d.portfolioId)) errors.push(`Unknown portfolio "${d.portfolioId}".`);
      if ((d.percent === undefined) === (d.amountUsd === undefined)) errors.push("An overlay needs either a percent or a USD amount, not both.");
      if (d.percent !== undefined) percent(d.percent);
      if (d.amountUsd !== undefined && !Number.isFinite(d.amountUsd)) errors.push("The USD amount is not a number.");
      break;
    case "go_live_shift": {
      const pf = igcs.find((p) => p.id === d.portfolioId);
      if (!pf) errors.push(`"${d.portfolioId}" is not an IGCS project. Use one of ${igcs.map((p) => p.id).join(", ")}.`);
      else if (pf.availableForUse <= cutoff) errors.push(`${pf.id} has been in use since ${pf.availableForUse}; its go-live date can no longer move.`);
      else {
        const moved = addMonths(pf.availableForUse, d.months);
        if (moved <= cutoff) errors.push(`${pf.id} cannot go live in ${moved}: that month is already closed.`);
        if (moved <= pf.devStart) errors.push(`${pf.id} cannot go live before its development started (${pf.devStart}).`);
      }
      if (!Number.isInteger(d.months) || d.months === 0 || Math.abs(d.months) > 24) errors.push(`Months ${Number.isFinite(d.months) ? `${d.months} ` : ""}must be a whole number from -24 to 24, not 0.`);
      break;
    }
    case "capitalization_rate":
      if (d.portfolioId !== undefined && !igcs.some((p) => p.id === d.portfolioId)) errors.push(`"${d.portfolioId}" is not an IGCS project.`);
      percent(d.percent, -100, 50);
      break;
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Running a scenario
// ---------------------------------------------------------------------------------------------

/**
 * Applies a scenario's drivers to the gross forecast, one at a time, re-running the IGCS step after each,
 * and returns the scenario's lines, its asset run and the bridge from the base. Invalid drivers throw.
 */
export function runScenario(input: VersionInput, base: GrossForecast, scenario: Scenario): ScenarioResult {
  const { cutoff } = input;
  for (const d of scenario.drivers) {
    const errors = validateDriver(d, cutoff);
    if (errors.length) throw new Error(`${scenario.name}: ${describeDriver(d)}: ${errors.join(" ")}`);
  }
  const cutoffRate = new Map(ENTITIES.map((e) => [e.currency, input.fxAverage(e.currency, cutoff)]));
  const rateFactors: { currency: string; from: Period; factor: number }[] = [];
  const rateFactor = (ccy: string, p: Period) => rateFactors.filter((r) => r.currency === ccy && p >= r.from).reduce((f, r) => f * r.factor, 1);
  let igcs = igcsProjects(cutoff).map((p) => ({ ...p }));
  const capFactors = new Map<string, number>();
  const capFactor = (id: string) => capFactors.get(id) ?? 1;
  const lines = base.lines.map((l) => ({ ...l }));
  const usdOf = (l: ForecastLine) => toUsd(l.amountLc, cutoffRate.get(l.currency)! * rateFactor(l.currency, l.period));
  const run = () => withIgcs(input, lines, base.register, { igcs, capitalizationFactor: capFactor, rateFactor });
  const fnOf = (cc: string) => cc.slice(cc.lastIndexOf("-") + 1);
  const inRange = (p: Period, from: Period, to?: Period) => p >= from && (!to || p <= to);
  const scale = (match: (l: ForecastLine) => boolean, factor: number) => {
    for (const l of lines) {
      if (!match(l)) continue;
      l.amountLc = Math.round(l.amountLc * factor);
      l.amountUsd = usdOf(l);
    }
  };
  /** Adds local-currency cost to a key, split over its existing portfolio lines (or a new Unallocated line). */
  const addLc = (entity: string, account: string, cc: string, p: Period, lc: Cents) => {
    if (lc === 0) return;
    const existing = lines.filter((l) => l.entity === entity && l.account === account && l.costCenter === cc && l.period === p && l.amountLc > 0);
    const total = sum(existing.map((l) => l.amountLc));
    if (total <= 0) {
      const currency = ENTITIES.find((e) => e.id === entity)!.currency;
      const l: ForecastLine = { version: lines[0]?.version ?? "", scenario: scenario.id, entity, currency, account, costCenter: cc, portfolioId: UNALLOCATED, period: p, method: "driver", amountLc: lc, amountUsd: 0 };
      l.amountUsd = usdOf(l);
      lines.push(l);
      return;
    }
    let rest = lc;
    existing.forEach((l, i) => {
      const part = i === existing.length - 1 ? rest : Math.round((lc * l.amountLc) / total);
      rest -= part;
      l.amountLc += part;
      l.amountUsd = usdOf(l);
    });
  };

  // Lines are changed in place by the drivers, so the base totals are taken now, before any driver runs.
  const first = run();
  const start = costByYear(first.lines, first);
  let previous = start;
  const bridge: BridgeStep[] = [];
  let result = run();

  scenario.drivers.forEach((d, i) => {
    switch (d.kind) {
      case "hires": {
        const cc = costCenterCode(d.entity, d.itFunction);
        const months = periodRange(d.from, d.to ?? d.from);
        const starts = Array.from({ length: d.count }, (_, k) => months[Math.floor((k * months.length) / d.count)]!);
        const fte0 = input.drivers.find((r) => r.driver === "it_fte" && r.entity === d.entity && r.costCenter === cc && r.period === cutoff)?.value ?? 0;
        const horizon = periodRange(addMonths(cutoff, 1), LAST_FORECAST);
        horizon.forEach((p, k) => {
          const active = starts.filter((s) => s <= p).length;
          if (active === 0 || fte0 <= 0) return;
          // A hire costs what an average FTE of that cost center costs in that month (bonus and salary round included).
          const plannedFte = fte0 * (1 + ASSUMPTIONS.fteGrowthPerYear) ** ((k + 1) / 12);
          const at = (acct: string) => sum(lines.filter((l) => l.entity === d.entity && l.account === acct && l.costCenter === cc && l.period === p).map((l) => l.amountLc));
          const payroll = at("6100");
          const onCostRatio = payroll > 0 ? at("6110") / payroll : 0;
          const added = Math.round((payroll / plannedFte) * active);
          addLc(d.entity, "6100", cc, p, added);
          addLc(d.entity, "6110", cc, p, Math.round(added * onCostRatio));
        });
        break;
      }
      case "salary_increase":
        scale((l) => (l.account === "6100" || l.account === "6110") && (!d.entity || l.entity === d.entity) && l.period >= d.from, 1 + d.percent / 100);
        break;
      case "cloud_usage":
        scale((l) => l.account === "6400" && (!d.entity || l.entity === d.entity) && inRange(l.period, d.from, d.to), 1 + d.percent / 100);
        break;
      case "licence_price":
        scale((l) => l.account === "6300" && (!d.entity || l.entity === d.entity) && inRange(l.period, d.from, d.to), 1 + d.percent / 100);
        break;
      case "fx_rate":
        rateFactors.push({ currency: d.currency, from: d.from, factor: 1 / (1 + d.percent / 100) });
        for (const l of lines) if (l.currency === d.currency && l.period >= d.from) l.amountUsd = usdOf(l);
        break;
      case "overlay": {
        const match = (l: ForecastLine) => (!d.account || l.account === d.account) && (!d.itFunction || fnOf(l.costCenter) === d.itFunction)
          && (!d.entity || l.entity === d.entity) && (!d.portfolioId || l.portfolioId === d.portfolioId) && inRange(l.period, d.from, d.to);
        if (d.percent !== undefined) scale(match, 1 + d.percent / 100);
        else {
          const months = periodRange(d.from, d.to ?? d.from);
          const perMonthUsd = (d.amountUsd ?? 0) / months.length;
          for (const p of months) {
            const target = lines.filter((l) => match(l) && l.period === p && l.amountUsd > 0);
            const total = sum(target.map((l) => l.amountUsd));
            if (total <= 0) throw new Error(`${scenario.name}: ${describeDriver(d)}: no forecast cost matches in ${p}.`);
            for (const l of target) {
              const rate = cutoffRate.get(l.currency)! * rateFactor(l.currency, l.period);
              l.amountLc += Math.round(((perMonthUsd * l.amountUsd) / total) * rate * 100);
              l.amountUsd = usdOf(l);
            }
          }
        }
        break;
      }
      case "go_live_shift":
        igcs = igcs.map((p) => (p.id === d.portfolioId ? { ...p, availableForUse: addMonths(p.availableForUse, d.months) } : p));
        break;
      case "capitalization_rate":
        for (const p of igcs) if (!d.portfolioId || p.id === d.portfolioId) capFactors.set(p.id, capFactor(p.id) * (1 + d.percent / 100));
        break;
    }
    result = run();
    const now = costByYear(result.lines, result);
    bridge.push({ step: i + 1, label: describeDriver(d), driver: d, ebitdaEffectUsd: diff(previous.ebitda, now.ebitda), ebitEffectUsd: diff(previous.ebit, now.ebit) });
    previous = now;
  });

  const lab = (l: ForecastLine): ForecastLine => ({ ...l, scenario: scenario.id });
  const total = costByYear(result.lines, result);
  bridge.push({ step: 0, label: "Total", ebitdaEffectUsd: diff(start.ebitda, total.ebitda), ebitEffectUsd: diff(start.ebit, total.ebit) });
  return { lines: result.lines.map(lab), assets: result.assets, scenario, bridge };
}

/** Profit effect of a cost change: base cost minus new cost, per year. */
function diff(before: Record<number, Cents>, after: Record<number, Cents>): Record<number, Cents> {
  const out: Record<number, Cents> = {};
  for (const y of new Set([...Object.keys(before), ...Object.keys(after)].map(Number))) out[y] = (before[y] ?? 0) - (after[y] ?? 0);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The demo scenarios (FP&A's standard set)
// ---------------------------------------------------------------------------------------------

export const DEMO_SCENARIOS: readonly Scenario[] = [
  {
    id: "Upside", name: "Upside",
    description: "Cloud usage and licence prices 5% under plan from the 2027 renewals, hiring as planned, CTB initiatives on time.",
    drivers: [
      { kind: "cloud_usage", percent: -5, from: "2027-01", reason: "FinOps rightsizing program delivers" },
      { kind: "licence_price", percent: -5, from: "2027-01", reason: "Better terms at the January renewal" },
    ],
  },
  {
    id: "Downside", name: "Downside",
    description: "Cloud usage +15% and licence prices +8% from January 2027, and the HR system goes live 3 months late.",
    drivers: [
      { kind: "cloud_usage", percent: 15, from: "2027-01", reason: "Analytics workloads keep growing" },
      { kind: "licence_price", percent: 8, from: "2027-01", reason: "Vendor price increase at renewal" },
      { kind: "go_live_shift", portfolioId: "CTB-HRS", months: 3, reason: "HR system testing takes longer" },
    ],
  },
  {
    id: "Savings", name: "Savings levers",
    description: "Levers to close the gap to budget: contractors -15% and cloud usage -10% from April 2027, external IT services -10% from January 2027.",
    drivers: [
      { kind: "overlay", account: "6200", percent: -15, from: "2027-04", reason: "Convert or release contractors at contract end" },
      { kind: "cloud_usage", percent: -10, from: "2027-04", reason: "Reserved capacity and rightsizing" },
      { kind: "overlay", account: "6700", percent: -10, from: "2027-01", reason: "Consolidate external service vendors" },
    ],
  },
];
