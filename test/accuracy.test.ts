import { describe, expect, it } from "vitest";
import {
  backtest, bandsByHorizon, compareToActuals, pipelineBacktest, quantile, GROSS_ACCOUNTS, type AccuracyRow, type ForecastLine,
} from "../src/engine/forecast";
import { reconcileAsOf } from "../src/engine/reconcile";
import { generate } from "../src/engine/generate";
import { LAST_ACTUAL } from "../src/engine/masterdata";
import { sum } from "../src/engine/money";
import { build } from "../scripts/build-data";
import { readLocks } from "../scripts/locks";
import { loadModel } from "../src/engine/model";
import { readFileSync } from "node:fs";

describe("bands", () => {
  it("returns NaN, not zero, for a quantile of no data", () => {
    expect(Number.isNaN(quantile([], 0.9))).toBe(true);
  });

  it("extends sparse horizons around the last observed median, widening with the square root of the horizon", () => {
    const errs = [Array.from({ length: 10 }, (_, i) => (i - 4.5) / 100), [0.1, 0.2], []];
    const b = bandsByHorizon(errs, 6);
    expect(b.extendedByHorizon).toEqual([false, true, true]);
    const m = b.p50ByHorizon[0]!;
    expect(b.p50ByHorizon[2]).toBeCloseTo(m);
    expect(b.p90ByHorizon[2]! - m).toBeCloseTo((b.p90ByHorizon[0]! - m) * Math.sqrt(3));
    expect(b.p10ByHorizon[2]! - m).toBeCloseTo((b.p10ByHorizon[0]! - m) * Math.sqrt(3));
    expect(b.pointsByHorizon).toEqual([10, 2, 0]);
  });

  it("backtests statistical methods only from 24 months of history, so seasonal growth is tested as used", () => {
    const y = Array.from({ length: 30 }, (_, i) => 100 + i);
    const r = backtest(new Map([["X", [y]]]));
    expect(r.every((b) => b.points === 6 + 5 + 4 + 3 + 2 + 1)).toBe(true);
    expect(r.every((b) => b.absError >= 0 && b.actual > 0)).toBe(true);
  });
});

describe("accuracy of a version", () => {
  const line = (entity: string, account: string, period: string, lc: number, usd: number): ForecastLine => ({
    version: "FC-2026-06", scenario: "Base", entity, currency: entity === "US01" ? "USD" : "EUR", account, costCenter: `${entity}-INF`,
    portfolioId: "RTB-NET", period, method: "run_rate", amountLc: lc, amountUsd: usd,
  });
  const fx = (ccy: string, p: string) => (ccy === "USD" ? 1 : p === "2026-06" ? 0.9 : 0.5);

  it("compares gross accounts after the cutoff, both sides at the cutoff rate", () => {
    const rows = compareToActuals("2026-06", [
      line("DE01", "6500", "2026-07", 900, 1000),
      line("DE01", "6900", "2026-07", -500, -556), // engine posting: not gross, ignored
      line("DE01", "6500", "2026-12", 900, 1000), // after the last actual: nothing to compare with
    ], [
      { entity: "DE01", currency: "EUR", account: "6500", costCenter: "DE01-INF", period: "2026-07", amountLc: 990 },
      { entity: "DE01", currency: "EUR", account: "6500", costCenter: "DE01-APP", period: "2026-06", amountLc: 5000 }, // before the cutoff
    ], fx, "2026-11");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ horizon: 1, forecastLc: 900, actualLc: 990, forecastUsd: 1000, actualUsd: 1100 });
  });

  it("builds the total band from errors of the total, so offsetting errors do not widen it", () => {
    const row = (account: string, f: number, a: number): AccuracyRow => ({
      version: "v", cutoff: "2026-01", entity: "US01", currency: "USD", account, period: "2026-02", horizon: 1,
      forecastLc: f, actualLc: a, forecastUsd: f, actualUsd: a,
    });
    const origins = Array.from({ length: 8 }, () => [row("6500", 100, 110), row("6600", 100, 90)]);
    const p = pipelineBacktest(origins, { "6500": "run_rate", "6600": "run_rate" });
    expect(p.total.p10ByHorizon[0]).toBeCloseTo(0);
    expect(p.total.p90ByHorizon[0]).toBeCloseTo(0);
    expect(p.byAccount.find((b) => b.account === "6500")!.p50ByHorizon[0]).toBeCloseTo(0.1);
    expect(p.byAccount.find((b) => b.account === "6600")!.wape).toBeCloseTo(10 / 90);
  });
});

describe("as-of reconciliation", () => {
  it("is not changed by portfolio lines posted after the cutoff", () => {
    const d = generate();
    const opts = { mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: d.fxAverage };
    const before = reconcileAsOf(d.sourceGl, d.portfolioGl, "2026-06", opts);
    const later = d.portfolioGl.map((l) => (l.period > "2026-06" ? { ...l, amountLc: l.amountLc * 3, period: "2026-07" } : l));
    const after = reconcileAsOf(d.sourceGl, later, "2026-06", opts);
    expect(after.allocated).toEqual(before.allocated);
    expect(before.allocated.every((a) => a.period <= "2026-06")).toBe(true);
  });
});

describe("the data build", () => {
  const b = build({ write: false });
  const record = b.versions.at(-1)!;

  it("ties the workbench's selected rows to the forecast of record, one per entity, account and month", () => {
    const selected = b.methodRows.filter((r) => r[9] === true);
    const keys = selected.map((r) => `${r[1]}|${r[2]}|${r[4]}`);
    expect(new Set(keys).size).toBe(keys.length);
    const total = sum(selected.map((r) => Math.round(Number(r[6]) * 100)));
    const fc = sum(record.lines.filter((l) => GROSS_ACCOUNTS.has(l.account)).map((l) => l.amountUsd));
    expect(total).toBe(fc);
  });

  it("separates actual and planned IGCS capitalization, with planned amounts equal to the forecast's 6900 credit", () => {
    const planned = b.assets.capitalization.filter((c) => c.period > LAST_ACTUAL && c.period <= "2027-12");
    expect(planned.length).toBeGreaterThan(0);
    // The HR system until its go-live, then the approved pipeline phases (CTB-CPR2, PRD-MOB2, CTB-HRS2).
    expect(planned.filter((c) => c.assetId.startsWith("CTB-HRS-")).every((c) => c.period < "2027-03")).toBe(true);
    expect(planned.every((c) => /^(CTB-HRS|CTB-CPR2|PRD-MOB2|CTB-HRS2)-/.test(c.assetId))).toBe(true);
    const credit = sum(record.lines.filter((l) => l.account === "6900").map((l) => l.amountUsd));
    expect(sum(planned.map((c) => c.capitalizedUsd))).toBe(-credit);
    expect(b.assetMismatch).toEqual([]);
  });

  it("gives every route of record its own band, and the total band for every forecast month", () => {
    for (const a of b.pipeline.byAccount) {
      expect(a.p10ByHorizon.every(Number.isFinite)).toBe(true);
      expect(a.p90ByHorizon.every((q, k) => q >= a.p10ByHorizon[k]!)).toBe(true);
    }
    expect(b.pipeline.total.p90ByHorizon).toHaveLength(13);
    expect(b.pipeline.total.p90ByHorizon.every(Number.isFinite)).toBe(true);
  });

  it("includes the planned hardware refresh in the roll-forward, tying to the 6800 forecast in local currency", () => {
    const rf = new Map<string, number>();
    for (const r of b.assets.rollforward) {
      if (!r.assetId.startsWith("HW-") || r.period <= LAST_ACTUAL || r.period > "2027-12") continue;
      const entity = r.assetId.split("-")[1]!;
      rf.set(entity, (rf.get(entity) ?? 0) + r.amortizationLc);
    }
    const fc = new Map<string, number>();
    for (const l of record.lines) if (l.account === "6800") fc.set(l.entity, (fc.get(l.entity) ?? 0) + l.amountLc);
    expect(rf.size).toBe(6);
    for (const [entity, v] of rf) expect(v).toBe(fc.get(entity));
  });

  it("measures locked versions only on months after their cutoff", () => {
    expect(b.versionAccuracy.length).toBeGreaterThan(0);
    expect(b.versionAccuracy.every((r) => r.period > r.cutoff && r.period <= LAST_ACTUAL && r.horizon >= 1)).toBe(true);
  });

  it("keeps every locked version identical to its recorded hash", () => {
    const locked = readLocks();
    expect(locked.size).toBe(b.locks.length);
    for (const l of b.locks) expect(locked.get(l.version)?.sha256).toBe(l.sha256);
  });

  it("gives the web app the same Base scenario as the data build (loadModel on the config files)", () => {
    const m = loadModel({
      approvalsCsv: readFileSync("config/approved_reviews.csv", "utf8"),
      methodsCsv: readFileSync("config/forecast_methods.csv", "utf8"),
      risksCsv: readFileSync("config/risks_opportunities.csv", "utf8"),
    });
    const base = b.scenarios[0]!;
    expect(m.base.lines.length).toBe(base.lines.length);
    expect(m.base.lines.map((l) => l.amountUsd)).toEqual(base.lines.map((l) => l.amountUsd));
    expect(m.reconciliation.allocated.length).toBe(b.result.allocated.length);
    expect(m.risks.length).toBeGreaterThan(0);
  });
});
