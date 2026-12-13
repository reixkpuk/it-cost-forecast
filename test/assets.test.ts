import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { generate } from "../src/engine/generate";
import { reconcile } from "../src/engine/reconcile";
import { hardwareDepreciationLc, igcsPortfolios, monthsBetween, runAssets, straightLine, timeTracking } from "../src/engine/assets";
import { allocationKeys, showback } from "../src/engine/showback";
import { addMonths, periodRange } from "../src/engine/period";
import { sum } from "../src/engine/money";
import { CAPITALIZABLE_FACTOR, IMPAIRMENTS, LAST_ACTUAL } from "../src/engine/masterdata";

describe("straight-line depreciation", () => {
  it("charges exactly the cost over the useful life (property)", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1e11 }), fc.integer({ min: 1, max: 120 }), (cost, life) => {
      const months = periodRange("2024-01", addMonths("2024-01", life + 5));
      expect(sum(months.map((p) => straightLine(cost, "2024-01", life, p)))).toBe(cost);
      expect(straightLine(cost, "2024-01", life, addMonths("2024-01", life))).toBe(0);
    }));
  });
});

describe("IGCS capitalization and asset roll-forward", () => {
  const d = generate();
  const fx = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  const { allocated } = reconcile(d.sourceGl, d.portfolioGl, {
    mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: (c, p) => fx.get(`${c}|${p}`)!,
  });
  const tracking = timeTracking();
  const r = runAssets(allocated, d.hardware, tracking, d.fxAverage, d.fxClosing);
  const pf = new Map(igcsPortfolios().map((p) => [p.id, p]));

  it("capitalizes only development-phase cost of IGCS projects on capitalizable accounts", () => {
    for (const c of r.capitalization) {
      const p = pf.get(c.portfolioId)!;
      expect(c.period >= p.devStart && c.period < p.availableForUse).toBe(true);
      expect(CAPITALIZABLE_FACTOR[c.account]).toBeDefined();
      expect(c.capitalizedLc).toBeLessThanOrEqual(c.costLc);
    }
    expect(r.capitalization.some((c) => c.portfolioId === "CTB-DPL")).toBe(false); // SaaS: expensed
  });

  it("posts the capitalization as a credit to account 6900 for the same amount", () => {
    const credit = sum(r.plPostings.filter((p) => p.account === "6900").map((p) => p.amountLc));
    expect(credit).toBe(-sum(r.capitalization.map((c) => c.capitalizedLc)));
  });

  it("keeps every roll-forward row consistent: opening + additions - amortization - impairment = closing", () => {
    for (const x of r.rollforward) {
      expect(x.openingLc + x.additionsLc - x.amortizationLc - x.impairmentLc).toBe(x.closingLc);
      expect(x.openingUsd + x.additionsUsd - x.amortizationUsd - x.impairmentUsd + x.fxDifferenceUsd).toBe(x.closingUsd);
    }
    const byAsset = new Map<string, typeof r.rollforward>();
    for (const x of r.rollforward) byAsset.set(x.assetId, [...(byAsset.get(x.assetId) ?? []), x]);
    for (const rows of byAsset.values()) {
      rows.slice(1).forEach((x, i) => expect(x.openingLc).toBe(rows[i]!.closingLc));
    }
  });

  it("starts amortization in the available-for-use month and never before", () => {
    for (const a of r.assets.filter((a) => a.assetType === "IGCS")) {
      const rows = r.rollforward.filter((x) => x.assetId === a.assetId);
      expect(rows.filter((x) => x.period < a.availableForUse).every((x) => x.amortizationLc === 0)).toBe(true);
      expect(rows.filter((x) => x.period >= a.availableForUse).every((x) => x.additionsLc === 0)).toBe(true);
    }
  });

  it("writes off the impaired share and re-spreads the rest over the remaining life", () => {
    const imp = IMPAIRMENTS[0]!;
    const asset = r.assets.find((a) => a.portfolioId === imp.portfolioId)!;
    const rows = r.rollforward.filter((x) => x.assetId === asset.assetId);
    const at = rows.find((x) => x.period === imp.period)!;
    const after = rows.find((x) => x.period === addMonths(imp.period, 1))!;
    expect(at.impairmentLc).toBe(Math.round((at.openingLc - at.amortizationLc) * imp.share));
    expect(after.amortizationLc).toBeLessThan(at.amortizationLc);
    const end = rows.find((x) => monthsBetween(asset.availableForUse, x.period) === asset.usefulLifeMonths - 1)!;
    expect(end.closingLc).toBe(0);
  });

  it("derives the GL's hardware depreciation from the asset register", () => {
    const gl = d.sourceGl.filter((s) => s.account === "6800" && s.amountLc > 0);
    const matching = gl.filter((s) => s.amountLc === hardwareDepreciationLc(d.hardware, s.entity, s.costCenter, s.period));
    expect(gl.length - matching.length).toBe(0);
  });

  it("splits showback so business units add up to each portfolio's P&L cost", () => {
    const cost = new Map<string, number>();
    const add = (k: string, v: number) => cost.set(k, (cost.get(k) ?? 0) + v);
    for (const a of allocated) add(`${a.portfolioId}|${a.period}`, a.finalUsd);
    for (const p of r.plPostings) if (p.period <= LAST_ACTUAL) add(`${p.portfolioId}|${p.period}`, p.amountUsd);
    const lines = showback(cost, allocationKeys());
    const shown = new Map<string, number>();
    for (const l of lines) shown.set(`${l.portfolioId}|${l.period}`, (shown.get(`${l.portfolioId}|${l.period}`) ?? 0) + l.amountUsd);
    for (const [k, v] of cost) if (v !== 0) expect(shown.get(k)).toBe(v);
  });
});
