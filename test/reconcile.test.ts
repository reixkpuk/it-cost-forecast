import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { reconcile, splitProportionally, UNALLOCATED } from "../src/engine/reconcile";
import { sum } from "../src/engine/money";
import type { PortfolioLine, SourceLine } from "../src/engine/types";

const ident = new Map([["6100", "6100"], ["6200", "6200"]]);
const cc = new Map([["US01-APP", "US01-APP"]]);
const opts = (rate = 1, approvals = new Set<string>()) => ({
  mapAccount: ident, mapCostCenter: cc, fxAverage: () => rate, approvals,
});
const src = (amountLc: number, period = "2026-01", account = "6100"): SourceLine => ({
  entity: "US01", currency: "USD", account, costCenter: "US01-APP", period, amountLc,
});
const pf = (portfolioId: string, amountLc: number, period = "2026-01", account = "6100"): PortfolioLine => ({
  ...src(amountLc, period, account), portfolioId,
});

describe("splitProportionally", () => {
  it("always sums to the total, to the cent", () => {
    fc.assert(fc.property(
      fc.integer({ min: -1e12, max: 1e12 }),
      fc.array(fc.integer({ min: 1, max: 1e10 }), { minLength: 1, maxLength: 12 }),
      (total, weights) => sum(splitProportionally(total, weights)) === total,
    ));
  });
  it("keeps each part within one cent of its exact share, except the line taking the leftover", () => {
    const parts = splitProportionally(100_00, [60_000_00, 30_000_00]);
    expect(parts).toEqual([66_67, 33_33]);
  });
});

describe("reconcile", () => {
  it("matches the spec example: 100,000 vs 60,000 + 30,000 becomes 66,667 and 33,333", () => {
    const r = reconcile([src(100_000_00)], [pf("A", 60_000_00), pf("B", 30_000_00)], opts(1, new Set(["US01|6100|US01-APP|2026-01"])));
    const final = Object.fromEntries(r.allocated.map((a) => [a.portfolioId, a.finalLc]));
    expect(final).toEqual({ A: 66_666_67, B: 33_333_33 });
    expect(r.allocated.every((a) => a.status === "approved")).toBe(true);
  });

  it("allocated totals equal the source for every key, in local currency and USD (property)", () => {
    fc.assert(fc.property(
      fc.integer({ min: -5e9, max: 5e9 }),
      fc.array(fc.tuple(fc.constantFrom("A", "B", "C", "D"), fc.integer({ min: -5e9, max: 5e9 })), { maxLength: 6 }),
      fc.double({ min: 0.5, max: 200, noNaN: true }),
      fc.boolean(),
      (S, lines, rate, approved) => {
        const approvals = new Set(approved ? ["US01|6100|US01-APP|2026-01"] : []);
        const r = reconcile([src(S)], lines.map(([id, v]) => pf(id, v)), opts(rate, approvals));
        const lc = sum(r.allocated.map((a) => a.finalLc));
        expect(lc).toBe(S === 0 && r.allocated.length === 0 ? 0 : S);
        expect(r.controls.every((c) => c.differenceUsd === 0)).toBe(true);
        expect(r.allocated.every((a) => Number.isInteger(a.finalLc) && Number.isInteger(a.finalUsd))).toBe(true);
      },
    ), { numRuns: 500 });
  });

  it("allocates small variances automatically, in proportion to each portfolio's share", () => {
    const r = reconcile([src(1_010_000_00)], [pf("A", 750_000_00), pf("B", 250_000_00)], opts());
    expect(r.allocated.map((a) => [a.portfolioId, a.finalLc, a.status])).toEqual([
      ["A", 757_500_00, "auto"], ["B", 252_500_00, "auto"],
    ]);
  });

  it("needs both thresholds: 20% of a small key is not material", () => {
    const r = reconcile([src(1_200_00)], [pf("A", 1_000_00)], opts());
    expect(r.allocated[0]!.status).toBe("auto");
  });

  it("parks large unapproved variances on Unallocated and leaves the lines untouched", () => {
    const r = reconcile([src(1_000_000_00)], [pf("A", 600_000_00), pf("B", 300_000_00)], opts());
    const final = Object.fromEntries(r.allocated.map((a) => [a.portfolioId, a.finalLc]));
    expect(final).toEqual({ A: 600_000_00, B: 300_000_00, [UNALLOCATED]: 100_000_00 });
    expect(r.exceptions.map((x) => [x.issue, x.status])).toEqual([["above_tolerance", "pending_review"]]);
  });

  it("never allocates when source and portfolio totals have opposite signs", () => {
    const r = reconcile([src(-50_000_00)], [pf("A", 200_000_00)], opts(1, new Set(["US01|6100|US01-APP|2026-01"])));
    expect(r.allocated.find((a) => a.portfolioId === "A")!.finalLc).toBe(200_000_00);
    expect(r.allocated.find((a) => a.portfolioId === UNALLOCATED)!.finalLc).toBe(-250_000_00);
    expect(r.allocated[0]!.rule).toBe("opposite_sign");
  });

  it("never allocates when portfolio lines nearly cancel out", () => {
    const r = reconcile([src(10_000_00)], [pf("A", 100_000_00), pf("B", -95_000_00)], opts());
    expect(r.allocated[0]!.rule).toBe("near_cancel");
    expect(r.allocated.find((a) => a.portfolioId === UNALLOCATED)!.finalLc).toBe(5_000_00);
  });

  it("splits a key with no portfolio lines by the last 3 months of shares", () => {
    const r = reconcile(
      [src(100_00, "2025-12"), src(300_00, "2026-01")],
      [pf("A", 25_00, "2025-12"), pf("B", 75_00, "2025-12")],
      opts(),
    );
    const jan = r.allocated.filter((a) => a.period === "2026-01");
    expect(jan.map((a) => [a.portfolioId, a.finalLc, a.rule])).toEqual([["A", 75_00, "historical_split"], ["B", 225_00, "historical_split"]]);
  });

  it("books a key with no lines and no history to Unallocated", () => {
    const r = reconcile([src(500_00)], [], opts());
    expect(r.allocated.map((a) => [a.portfolioId, a.status])).toEqual([[UNALLOCATED, "not_allocated"]]);
  });

  it("moves portfolio lines booked a month late to the month the source booked them", () => {
    const r = reconcile([src(1_000_00, "2026-03")], [pf("A", 1_000_00, "2026-04")], opts());
    expect(r.allocated.map((a) => [a.portfolioId, a.period, a.finalLc])).toEqual([["A", "2026-03", 1_000_00]]);
    expect(r.exceptions[0]!.issue).toBe("timing_moved");
  });

  it("removes portfolio lines with no source in the month or next to it", () => {
    const r = reconcile([src(1_000_00, "2026-01")], [pf("A", 1_000_00, "2026-01"), pf("A", 7_00, "2026-06")], opts());
    expect(r.allocated).toHaveLength(1);
    expect(r.exceptions.map((x) => x.issue)).toEqual(["removed_no_source"]);
  });

  it("maps legacy codes and logs codes it cannot map", () => {
    const r = reconcile([src(100_00)], [{ ...pf("A", 100_00), account: "9999" }], opts());
    expect(r.exceptions.map((x) => x.issue)).toContain("unmapped_code");
  });
});
