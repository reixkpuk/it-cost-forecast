import { describe, expect, it } from "vitest";
import { allocationKeys, divisionShares, showback } from "../src/engine/showback";
import { BUSINESS_UNITS, LAST_ACTUAL, LAST_FORECAST, PORTFOLIOS } from "../src/engine/masterdata";

describe("division shares (Power BI division detail)", () => {
  const keys = allocationKeys();
  const shares = divisionShares(keys, LAST_FORECAST);

  it("cover every portfolio, business unit and month, and add up to exactly 1", () => {
    const byPortfolioMonth = new Map<string, number[]>();
    for (const s of shares) byPortfolioMonth.set(`${s.portfolioId}|${s.period}`, [...(byPortfolioMonth.get(`${s.portfolioId}|${s.period}`) ?? []), Math.round(s.share * 1e6)]);
    for (const [k, micro] of byPortfolioMonth) {
      expect(micro.length, k).toBe(BUSINESS_UNITS.length);
      expect(micro.reduce((a, b) => a + b, 0), k).toBe(1e6);
    }
    expect(new Set(shares.map((s) => s.portfolioId)).size).toBe(PORTFOLIOS.length);
    expect(shares.at(-1)!.period).toBe(LAST_FORECAST);
  });

  it("equal the showback key shares in actual months", () => {
    const cost = new Map(PORTFOLIOS.map((p) => [`${p.id}|${LAST_ACTUAL}`, 100_000_00]));
    const shown = showback(cost, keys);
    for (const line of shown) {
      const s = shares.find((x) => x.portfolioId === line.portfolioId && x.businessUnit === line.businessUnit && x.period === LAST_ACTUAL)!;
      expect(Math.abs(s.share - line.keyShare)).toBeLessThanOrEqual(2e-6);
    }
  });

  it("hold the last actual month's shares in forecast months", () => {
    const last = shares.filter((s) => s.period === LAST_ACTUAL);
    const future = shares.filter((s) => s.period === LAST_FORECAST);
    expect(future.every((s) => !s.isActual)).toBe(true);
    expect(future.map((s) => s.share)).toEqual(last.map((s) => s.share));
  });
});
