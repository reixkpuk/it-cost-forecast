/**
 * The web app's figures against the published data: the browser runs the same engine, and these tests make
 * sure what the pages show is what the CSVs in data/ say (to the cent).
 */
import { describe, expect, it } from "vitest";
import { readCsv } from "../src/engine/csv";
import { LAST_ACTUAL } from "../src/engine/masterdata";
import { DEMO_SCENARIOS } from "../src/engine/scenarios";
import { outlookRange } from "../src/engine/risks";
import { versionId } from "../src/engine/forecast";
import { lockOf, readLocks } from "../scripts/locks";
import { TREND_FROM, actualEbitdaByMonth, evaluate, getModel, yearFigures } from "../web/src/model";

const cents = (v: string | undefined) => Math.round(Number(v) * 100);

describe("the web app's model", () => {
  const m = getModel();

  it("shows the locked forecast of record as the Base", () => {
    const locked = readLocks().get(versionId(LAST_ACTUAL))!;
    expect(lockOf(locked.version, LAST_ACTUAL, m.base.lines).sha256).toBe(locked.sha256);
  });

  it("shows actual IT cost in EBITDA by month equal to the source GL less depreciation, plus the actual capitalization credit", () => {
    const expected = new Map<string, number>();
    for (const r of readCsv("data/fact_gl_source.csv")) {
      if (r.period! < TREND_FROM || r.period! > LAST_ACTUAL || r.account === "6800") continue;
      expected.set(r.period!, (expected.get(r.period!) ?? 0) + cents(r.amount_usd));
    }
    for (const r of readCsv("data/fact_pl_postings.csv")) {
      if (r.account !== "6900" || r.is_actual !== "true" || r.period! < TREND_FROM || r.period! > LAST_ACTUAL) continue;
      expected.set(r.period!, (expected.get(r.period!) ?? 0) + cents(r.amount_usd));
    }
    const shown = actualEbitdaByMonth();
    expect(shown.size).toBe(12);
    for (const [p, v] of shown) expect(v).toBe(expected.get(p));
  });

  it("shows each demo scenario's FY2027 effects equal to the published bridge totals", () => {
    const bridge = readCsv("data/fact_scenario_bridge.csv");
    const base = yearFigures(m.base, 2027);
    for (const s of DEMO_SCENARIOS) {
      const f = yearFigures(evaluate(s), 2027);
      const row = bridge.find((r) => r.scenario === s.id && r.step === "0" && r.year === "2027")!;
      expect(base.ebitdaCost - f.ebitdaCost).toBe(cents(row.ebitda_effect_usd));
      expect(base.ebitCost - f.ebitCost).toBe(cents(row.ebit_effect_usd));
    }
  });

  it("shows the risks and opportunities range from the published months", () => {
    const months = readCsv("data/fact_risk_opportunity_months.csv").filter((r) => r.period!.startsWith("2027"));
    const range = outlookRange(m.riskMonths, 2027);
    expect(range.netExpectedUsd).toBe(months.reduce((s, r) => s + cents(r.expected_usd), 0));
    expect(range.risksUsd).toBe(months.filter((r) => r.type === "risk").reduce((s, r) => s + cents(r.amount_usd), 0));
  });
});
