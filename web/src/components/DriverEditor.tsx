import { ACCOUNTS, ENTITIES, IT_FUNCTIONS, LAST_ACTUAL, LAST_FORECAST, PORTFOLIOS } from "../../../src/engine/masterdata";
import { addMonths, periodRange } from "../../../src/engine/period";
import { igcsPortfolios } from "../../../src/engine/assets";
import { describeDriver, validateDriver, type Driver } from "../../../src/engine/scenarios";
import { monthLabel } from "../format";

export const DRIVER_KINDS: readonly { kind: Driver["kind"]; label: string }[] = [
  { kind: "hires", label: "Hires" },
  { kind: "salary_increase", label: "Salary increase" },
  { kind: "cloud_usage", label: "Cloud usage" },
  { kind: "licence_price", label: "Licence prices" },
  { kind: "fx_rate", label: "Exchange rate" },
  { kind: "overlay", label: "Overlay (percent or amount)" },
  { kind: "go_live_shift", label: "IGCS go-live date" },
  { kind: "capitalization_rate", label: "IGCS capitalized share" },
];

const FIRST = addMonths(LAST_ACTUAL, 1);
const MONTHS = periodRange(FIRST, LAST_FORECAST);
const CURRENCIES = [...new Set(ENTITIES.map((e) => e.currency))].filter((c) => c !== "USD");

export function newDriver(kind: Driver["kind"]): Driver {
  switch (kind) {
    case "hires": return { kind, entity: "PL01", itFunction: "APP", count: 4, from: "2027-04", to: "2027-06", reason: "" };
    case "salary_increase": return { kind, percent: 1, from: "2027-04", reason: "" };
    case "cloud_usage": return { kind, percent: 10, from: "2027-04", reason: "" };
    case "licence_price": return { kind, percent: 5, from: "2027-01", reason: "" };
    case "fx_rate": return { kind, currency: "EUR", percent: 5, from: "2027-01", reason: "" };
    case "overlay": return { kind, account: "6200", percent: -10, from: "2027-04", reason: "" };
    case "go_live_shift": return { kind, portfolioId: "CTB-HRS", months: 3, reason: "" };
    case "capitalization_rate": return { kind, percent: -10, reason: "" };
  }
}

type Patch = Record<string, unknown>;

/** Edits one driver; problems show under it and the driver is left out of the scenario until it is valid. */
export function DriverEditor({ driver, index, onChange, onRemove }: {
  driver: Driver;
  index: number;
  onChange: (d: Driver) => void;
  onRemove: () => void;
}) {
  const errors = validateDriver(driver, LAST_ACTUAL);
  const set = (patch: Patch) => {
    const next = { ...driver, ...patch } as Record<string, unknown>;
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next[k];
    onChange(next as unknown as Driver);
  };
  const id = (f: string) => `d${index}-${f}`;
  const d = driver as Driver & Record<string, unknown>;

  const select = (field: string, label: string, options: { value: string; label: string }[], optional?: string) => (
    <label className="field" htmlFor={id(field)}>
      <span>{label}</span>
      <select id={id(field)} value={(d[field] as string | undefined) ?? ""} onChange={(e) => set({ [field]: e.target.value || undefined })}>
        {optional && <option value="">{optional}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const month = (field: string, label: string, optional?: string) =>
    select(field, label, MONTHS.map((p) => ({ value: p, label: monthLabel(p) })), optional);
  const number = (field: string, label: string, step = 1) => (
    <label className="field narrow" htmlFor={id(field)}>
      <span>{label}</span>
      <input
        id={id(field)}
        type="number"
        step={step}
        value={Number.isFinite(d[field] as number) ? (d[field] as number) : ""}
        onChange={(e) => set({ [field]: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
      />
    </label>
  );
  const entities = ENTITIES.map((e) => ({ value: e.id, label: `${e.id} ${e.country}` }));
  const functions = IT_FUNCTIONS.map((f) => ({ value: f.code, label: `${f.code} ${f.name}` }));
  const igcs = igcsPortfolios().filter((p) => p.availableForUse > LAST_ACTUAL).map((p) => ({ value: p.id, label: `${p.id} ${PORTFOLIOS.find((x) => x.id === p.id)?.name ?? ""}` }));
  const allIgcs = igcsPortfolios().map((p) => ({ value: p.id, label: `${p.id} ${PORTFOLIOS.find((x) => x.id === p.id)?.name ?? ""}` }));

  let fields;
  switch (driver.kind) {
    case "hires":
      fields = <>{select("entity", "Entity", entities)}{select("itFunction", "IT function", functions)}{number("count", "Hires")}{month("from", "First start")}{month("to", "Last start", "Same month")}</>;
      break;
    case "salary_increase":
      fields = <>{select("entity", "Entity", entities, "All entities")}{number("percent", "Percent", 0.5)}{month("from", "From")}</>;
      break;
    case "cloud_usage":
    case "licence_price":
      fields = <>{select("entity", "Entity", entities, "All entities")}{number("percent", "Percent", 0.5)}{month("from", "From")}{month("to", "To", "End of forecast")}</>;
      break;
    case "fx_rate":
      fields = <>{select("currency", "Currency", CURRENCIES.map((c) => ({ value: c, label: c })))}{number("percent", "Stronger by %", 0.5)}{month("from", "From")}</>;
      break;
    case "overlay": {
      const byAmount = driver.amountUsd !== undefined;
      fields = (
        <>
          {select("account", "Account", ACCOUNTS.map((a) => ({ value: a.code, label: `${a.code} ${a.name}` })), "All accounts")}
          {select("itFunction", "IT function", functions, "All functions")}
          {select("entity", "Entity", entities, "All entities")}
          {select("portfolioId", "Portfolio", PORTFOLIOS.filter((p) => p.id !== "UNALLOC").map((p) => ({ value: p.id, label: `${p.id} ${p.name}` })), "All portfolios")}
          <label className="field narrow" htmlFor={id("by")}>
            <span>Change by</span>
            <select id={id("by")} value={byAmount ? "amount" : "percent"} onChange={(e) => set(e.target.value === "amount" ? { amountUsd: 100000, percent: undefined } : { percent: -10, amountUsd: undefined })}>
              <option value="percent">Percent</option>
              <option value="amount">USD amount</option>
            </select>
          </label>
          {byAmount ? number("amountUsd", "USD in total", 10000) : number("percent", "Percent", 0.5)}
          {month("from", "From")}
          {month("to", "To", "End of forecast")}
        </>
      );
      break;
    }
    case "go_live_shift":
      fields = <>{select("portfolioId", "IGCS project", igcs)}{number("months", "Months later (negative = earlier)")}</>;
      break;
    case "capitalization_rate":
      fields = <>{select("portfolioId", "IGCS project", allIgcs, "All IGCS projects")}{number("percent", "Percent", 1)}</>;
      break;
  }

  return (
    <fieldset className={`driver ${errors.length ? "invalid" : ""}`}>
      <legend>
        <span className="driver-n">{index + 1}</span> {DRIVER_KINDS.find((k) => k.kind === driver.kind)?.label}
      </legend>
      <div className="driver-fields">
        {fields}
        <label className="field wide" htmlFor={id("reason")}>
          <span>Reason</span>
          <input id={id("reason")} type="text" value={driver.reason ?? ""} placeholder="Why this changes" onChange={(e) => set({ reason: e.target.value })} />
        </label>
      </div>
      <div className="driver-foot">
        {errors.length ? (
          <div role="alert"><ul className="errors">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>
        ) : (
          <span className="muted">{describeDriver(driver)}</span>
        )}
        <button type="button" className="ghost danger" onClick={onRemove}>Remove</button>
      </div>
    </fieldset>
  );
}
