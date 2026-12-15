import { describe, expect, it } from "vitest";
import { backtest, forecastVersion, statForecast, olsSlope, DEFAULT_METHODS } from "../src/engine/forecast";
import { generate } from "../src/engine/generate";
import { reconcile } from "../src/engine/reconcile";
import { runAssets, timeTracking } from "../src/engine/assets";
import { sum } from "../src/engine/money";
import { IGCS_PIPELINE, LAST_ACTUAL } from "../src/engine/masterdata";

describe("statistical methods", () => {
  it("run rate carries the average of the last 3 months", () => {
    expect(statForecast("run_rate", [1, 2, 3, 4, 5, 6], 2)).toEqual([5, 5]);
  });
  it("linear trend continues a straight line exactly", () => {
    const y = Array.from({ length: 30 }, (_, i) => 100 + 7 * i);
    expect(statForecast("linear_trend", y, 3).map(Math.round)).toEqual([310, 317, 324]);
    expect(olsSlope(y.slice(-12))).toBeCloseTo(7);
  });
  it("seasonal naive repeats last year's month with year-on-year growth", () => {
    const year1 = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
    const y = [...year1, ...year1.map((v) => v * 1.1)];
    const fc = statForecast("seasonal_naive_growth", y, 13);
    expect(fc[0]).toBeCloseTo(10 * 1.1 * 1.1);
    expect(fc[12]).toBeCloseTo(10 * 1.1 ** 3);
  });
});

describe("backtest", () => {
  it("ranks the linear trend first on a linear series, with near-zero WAPE", () => {
    const y = Array.from({ length: 36 }, (_, i) => 1000 + 25 * i);
    const r = backtest(new Map([["X", [y]]]));
    const best = r.find((b) => b.rank === 1)!;
    expect(best.method).toBe("linear_trend");
    expect(best.wape).toBeLessThan(1e-9);
    expect(r.map((b) => b.rank).sort()).toEqual([1, 2, 3]);
  });
});

describe("forecast versions on the demo data", () => {
  const d = generate();
  const fx = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  const { allocated } = reconcile(d.sourceGl, d.portfolioGl, {
    mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: (c, p) => fx.get(`${c}|${p}`)!,
  });
  const tracking = timeTracking();
  const run = (cutoff: string) => forecastVersion({
    cutoff, sourceGl: d.sourceGl, allocated: allocated.filter((a) => a.period <= cutoff), drivers: d.drivers,
    hardware: d.hardware, tracking, fxAverage: d.fxAverage, fxClosing: d.fxClosing,
  });
  const june = run("2026-06");
  const latest = run(LAST_ACTUAL);

  it("forecasts only months after the cutoff, with the method of record per account", () => {
    for (const l of june.lines) {
      expect(l.period > "2026-06").toBe(true);
      if (DEFAULT_METHODS[l.account]) expect(l.method).toBe(DEFAULT_METHODS[l.account]);
    }
  });

  it("does not forecast impairments or use ones booked after the cutoff", () => {
    expect(june.lines.some((l) => l.account === "6820")).toBe(false);
    expect(latest.lines.some((l) => l.account === "6820")).toBe(false);
  });

  it("stops cost for portfolios after their end date", () => {
    expect(latest.lines.some((l) => l.portfolioId === "CTB-ZTR" && l.period > "2026-12")).toBe(false);
  });

  it("forecast Jul-Nov 2026 from the June version within 5% of gross actuals", () => {
    const gross = (a: string) => !["6810", "6820", "6900"].includes(a);
    const fc = sum(june.lines.filter((l) => l.period <= LAST_ACTUAL && gross(l.account)).map((l) => l.amountUsd));
    const act = sum(d.sourceGl.filter((s) => s.period > "2026-06").map((s) => Math.round(s.amountLc / d.fxAverage(s.currency, s.period))));
    expect(Math.abs(fc / act - 1)).toBeLessThan(0.05);
  });

  it("matches the actual asset roll-forward for every actual month", () => {
    const actual = runAssets(allocated, d.hardware, tracking, d.fxAverage, d.fxClosing);
    const key = (r: { assetId: string; period: string }) => `${r.assetId}|${r.period}`;
    const fcRows = new Map(latest.assets.rollforward.map((r) => [key(r), r]));
    for (const r of actual.rollforward.filter((x) => x.period <= LAST_ACTUAL)) {
      expect(fcRows.get(key(r))?.closingLc).toBe(r.closingLc);
    }
  });

  it("capitalizes planned development cost of the HR system until it is available for use", () => {
    const cap = latest.assets.capitalization.filter((c) => c.period > LAST_ACTUAL && c.assetId.startsWith("CTB-HRS-"));
    expect(cap.length).toBeGreaterThan(0);
    expect(cap.every((c) => c.period < "2027-03")).toBe(true);
  });

  it("adds the approved IGCS pipeline only from the close that approved it, within each phase's development window", () => {
    const phases = new Map(IGCS_PIPELINE.map((x) => [x.id, x]));
    const inPhase = (assetId: string) => phases.get(assetId.slice(0, assetId.lastIndexOf("-")));
    // June's version predates the approval (Nov 2026 close): no pipeline asset.
    expect(june.assets.assets.some((a) => inPhase(a.assetId))).toBe(false);
    const planned = latest.assets.capitalization.filter((c) => c.period > LAST_ACTUAL);
    for (const c of planned) {
      const x = inPhase(c.assetId);
      if (!x) continue;
      expect(c.portfolioId).toBe(x.sourcePortfolioId);
      expect(c.period >= x.devStart && c.period < x.availableForUse).toBe(true);
    }
    for (const x of IGCS_PIPELINE) expect(planned.some((c) => inPhase(c.assetId) === x)).toBe(true);
    // Every 6900 credit in the forecast equals a planned capitalization line.
    const credit = sum(latest.lines.filter((l) => l.account === "6900").map((l) => l.amountUsd));
    expect(-credit).toBe(sum(planned.filter((c) => c.period <= "2027-12").map((c) => c.capitalizedUsd)));
    // Pipeline phases amortize from go-live (Jan 2028), after the forecast horizon.
    const pipeRows = latest.assets.rollforward.filter((r) => inPhase(r.assetId));
    expect(pipeRows.filter((r) => r.amortizationLc !== 0).every((r) => r.period >= inPhase(r.assetId)!.availableForUse)).toBe(true);
    expect(pipeRows.some((r) => r.amortizationLc !== 0)).toBe(true);
  });
});
