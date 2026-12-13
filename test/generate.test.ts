import { describe, expect, it } from "vitest";
import { generate } from "../src/engine/generate";
import { reconcile } from "../src/engine/reconcile";

describe("generated demo data", () => {
  const d = generate();
  const fxAvg = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  const r = reconcile(d.sourceGl, d.portfolioGl, {
    mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: (c, p) => fxAvg.get(`${c}|${p}`)!,
  });

  it("is deterministic", () => {
    const again = generate();
    expect(again.sourceGl).toEqual(d.sourceGl);
    expect(again.portfolioGl).toEqual(d.portfolioGl);
  });

  it("stays within the 200,000 actual-row budget", () => {
    expect(d.sourceGl.length + d.portfolioGl.length).toBeLessThan(200_000);
  });

  it("ties to the source GL for every entity and month", () => {
    expect(r.controls.filter((c) => c.differenceUsd !== 0)).toEqual([]);
  });

  it("exercises every reconciliation rule", () => {
    const issues = new Set(r.exceptions.map((x) => x.issue));
    for (const i of ["above_tolerance", "no_portfolio_lines", "timing_moved", "removed_no_source", "opposite_sign", "near_cancel", "unmapped_code"]) {
      expect(issues).toContain(i);
    }
  });

  it("has a realistic IT cost level: 200 to 350 million USD a year for about 20,000 employees", () => {
    const y2025 = d.sourceGl.filter((s) => s.period.startsWith("2025"))
      .reduce((a, s) => a + s.amountLc / fxAvg.get(`${s.currency}|${s.period}`)!, 0) / 100;
    expect(y2025).toBeGreaterThan(200e6);
    expect(y2025).toBeLessThan(350e6);
  });
});
