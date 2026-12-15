import { describe, expect, it } from "vitest";
import { generate } from "../src/engine/generate";
import { reconcileAsOf } from "../src/engine/reconcile";
import { timeTracking } from "../src/engine/assets";
import { forecastGross, forecastVersion, type ForecastLine, type VersionInput } from "../src/engine/forecast";
import { DEMO_SCENARIOS, runScenario, validateDriver, type Driver } from "../src/engine/scenarios";
import { LAST_ACTUAL } from "../src/engine/masterdata";
import { sum } from "../src/engine/money";
import { outlookRange, parseRisks, riskMonths } from "../src/engine/risks";
import { readCsv } from "../src/engine/csv";

const d = generate();
const input: VersionInput = {
  cutoff: LAST_ACTUAL, sourceGl: d.sourceGl, drivers: d.drivers, hardware: d.hardware, tracking: timeTracking(),
  allocated: reconcileAsOf(d.sourceGl, d.portfolioGl, LAST_ACTUAL, { mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: d.fxAverage }).allocated,
  fxAverage: d.fxAverage, fxClosing: d.fxClosing,
};
const gross = forecastGross(input);
const scenario = (drivers: Driver[]) => runScenario(input, gross, { id: "T", name: "Test", description: "", drivers });
const total = (lines: readonly ForecastLine[], f: (l: ForecastLine) => boolean, field: "amountLc" | "amountUsd" = "amountLc") =>
  sum(lines.filter(f).map((l) => l[field]));

describe("scenarios", () => {
  const base = scenario([]);

  it("with no drivers equals the forecast of record", () => {
    const record = forecastVersion(input);
    expect(base.lines.length).toBe(record.lines.length);
    expect(total(base.lines, () => true, "amountUsd")).toBe(total(record.lines, () => true, "amountUsd"));
  });

  it("scales cloud hosting from the start month only, and nothing else", () => {
    const s = scenario([{ kind: "cloud_usage", percent: 10, from: "2027-04" }]);
    const cloud = (l: ForecastLine) => l.account === "6400" && l.period >= "2027-04";
    expect(total(s.lines, cloud) / total(base.lines, cloud)).toBeCloseTo(1.1, 4);
    const other = (l: ForecastLine) => l.account !== "6400" && l.account !== "6900" && l.account !== "6810";
    expect(total(s.lines, other)).toBe(total(base.lines, other));
    expect(total(s.lines, (l) => l.account === "6400" && l.period < "2027-04")).toBe(total(base.lines, (l) => l.account === "6400" && l.period < "2027-04"));
  });

  it("adds hires to payroll and on-costs of one cost center from their start months", () => {
    const s = scenario([{ kind: "hires", entity: "PL01", itFunction: "APP", count: 4, from: "2027-04", to: "2027-06" }]);
    const cc = (acct: string, p: string) => (l: ForecastLine) => l.costCenter === "PL01-APP" && l.account === acct && l.period === p;
    expect(total(s.lines, cc("6100", "2027-03"))).toBe(total(base.lines, cc("6100", "2027-03")));
    const added = (p: string) => total(s.lines, cc("6100", p)) - total(base.lines, cc("6100", p));
    // 4 hires over 3 months start in Apr, Apr, May, Jun: 2, 3 and 4 active.
    expect(added("2027-05") / added("2027-04")).toBeCloseTo(3 / 2 * (total(base.lines, cc("6100", "2027-05")) / total(base.lines, cc("6100", "2027-04"))), 1);
    expect(added("2027-12")).toBeGreaterThan(0);
    expect(total(s.lines, cc("6110", "2027-07"))).toBeGreaterThan(total(base.lines, cc("6110", "2027-07")));
    expect(total(s.lines, (l) => l.costCenter !== "PL01-APP" && l.account === "6100")).toBe(total(base.lines, (l) => l.costCenter !== "PL01-APP" && l.account === "6100"));
  });

  it("applies a capitalization rate on all IGCS projects to the approved pipeline phases too", () => {
    const s = scenario([{ kind: "capitalization_rate", percent: 20 }]);
    const capOf = (r: { assets: { capitalization: readonly { assetId: string; period: string; capitalizedLc: number }[] } }, prefix: string) =>
      sum(r.assets.capitalization.filter((c) => c.assetId.startsWith(prefix) && c.period > "2026-11").map((c) => c.capitalizedLc));
    for (const prefix of ["CTB-HRS-", "CTB-CPR2-", "PRD-MOB2-", "CTB-HRS2-"]) {
      expect(capOf(base, prefix)).toBeGreaterThan(0);
      expect(capOf(s, prefix) / capOf(base, prefix)).toBeCloseTo(1.2, 2);
    }
  });

  it("moves an IGCS go-live: capitalization continues and amortization starts later", () => {
    const s = scenario([{ kind: "go_live_shift", portfolioId: "CTB-HRS", months: 3 }]);
    // The HR system's own assets (CTB-HRS-<entity>), not the later HR analytics phase (CTB-HRS2).
    const hrs = (assetId: string) => assetId.startsWith("CTB-HRS-");
    const lastCap = (r: { assets: { capitalization: readonly { assetId: string; period: string }[] } }) =>
      r.assets.capitalization.filter((c) => hrs(c.assetId) && c.period > "2026-11").map((c) => c.period).sort().at(-1);
    const firstAmort = (r: { assets: { rollforward: readonly { assetId: string; period: string; amortizationLc: number }[] } }) =>
      r.assets.rollforward.filter((x) => hrs(x.assetId) && x.amortizationLc !== 0).map((x) => x.period).sort()[0];
    expect(lastCap(base)).toBe("2027-02");
    expect(lastCap(s)).toBe("2027-05");
    expect(firstAmort(base)).toBe("2027-03");
    expect(firstAmort(s)).toBe("2027-06");
    const effect = s.bridge.find((b) => b.step === 1)!;
    expect(effect.ebitdaEffectUsd[2027]).toBeGreaterThan(0); // more development cost capitalized in 2027
    expect(effect.ebitEffectUsd[2028]).toBeLessThan(0); // paid back as higher amortization later
  });

  it("translates at a stronger currency without changing local amounts", () => {
    const s = scenario([{ kind: "fx_rate", currency: "EUR", percent: 10, from: "2027-01" }]);
    const de = (l: ForecastLine) => l.entity === "DE01" && l.period >= "2027-01" && l.account === "6100";
    expect(total(s.lines, de)).toBe(total(base.lines, de));
    expect(total(s.lines, de, "amountUsd") / total(base.lines, de, "amountUsd")).toBeCloseTo(1.1, 4);
  });

  it("spreads a USD overlay evenly over its months", () => {
    const s = scenario([{ kind: "overlay", account: "6700", amountUsd: 1_200_000, from: "2027-01", to: "2027-12" }]);
    const ext = (l: ForecastLine) => l.account === "6700";
    expect(Math.abs(total(s.lines, ext, "amountUsd") - total(base.lines, ext, "amountUsd") - 120_000_000)).toBeLessThan(1000);
  });

  it("builds a bridge whose steps add up to the total in every year", () => {
    for (const sc of DEMO_SCENARIOS) {
      const r = runScenario(input, gross, sc);
      const t = r.bridge.find((b) => b.step === 0)!;
      for (const y of Object.keys(t.ebitEffectUsd).map(Number)) {
        expect(sum(r.bridge.filter((b) => b.step > 0).map((b) => b.ebitEffectUsd[y] ?? 0))).toBe(t.ebitEffectUsd[y]);
        expect(sum(r.bridge.filter((b) => b.step > 0).map((b) => b.ebitdaEffectUsd[y] ?? 0))).toBe(t.ebitdaEffectUsd[y] ?? 0);
      }
    }
  });

  it("rejects drivers that do not fit the dimensions or the forecast months", () => {
    expect(validateDriver({ kind: "hires", entity: "FR01", itFunction: "APP", count: 2, from: "2027-01" }, LAST_ACTUAL)[0]).toMatch(/Unknown entity/);
    expect(validateDriver({ kind: "cloud_usage", percent: 5, from: "2026-10" }, LAST_ACTUAL)[0]).toMatch(/outside the forecast/);
    expect(validateDriver({ kind: "overlay", percent: 5, amountUsd: 10, from: "2027-01" }, LAST_ACTUAL)[0]).toMatch(/either a percent or a USD amount/);
    expect(validateDriver({ kind: "go_live_shift", portfolioId: "CTB-CPR", months: 2 }, LAST_ACTUAL)[0]).toMatch(/in use since/);
    expect(validateDriver({ kind: "fx_rate", currency: "USD", percent: 5, from: "2027-01" }, LAST_ACTUAL)[0]).toMatch(/Unknown currency/);
    expect(() => scenario([{ kind: "cloud_usage", percent: 5, from: "2029-01" }])).toThrow(/outside the forecast/);
  });
});

describe("risks and opportunities", () => {
  const items = parseRisks(readCsv(new URL("../config/risks_opportunities.csv", import.meta.url).pathname), LAST_ACTUAL);

  it("spreads every open item over its months to the cent", () => {
    const months = riskMonths(items);
    for (const it of items) {
      const sign = it.type === "risk" ? 1 : -1;
      expect(sum(months.filter((m) => m.itemId === it.itemId).map((m) => m.amountUsd))).toBe(sign * it.amountUsd);
    }
    const r = outlookRange(months, 2027);
    expect(r.risksUsd).toBe(sum(items.filter((i) => i.type === "risk").map((i) => i.amountUsd)));
    expect(r.opportunitiesUsd).toBe(sum(items.filter((i) => i.type === "opportunity").map((i) => i.amountUsd)));
  });

  it("rejects an item with an unknown function or a month outside the forecast", () => {
    const row = { item_id: "X", type: "risk", title: "t", it_function: "HR", entity: "", period_from: "2026-01", period_to: "2026-02", amount_usd: "10", probability: "0.5", owner: "o", status: "open", note: "" };
    expect(() => parseRisks([row], LAST_ACTUAL)).toThrow(/IT function "HR".*months/);
  });
});
