/**
 * The executive layer: headline numbers, drill-down, commentary, KPIs and the amortization outlook, tied to the
 * published CSVs in data/ (to the cent) and checked for internal consistency.
 */
import { describe, expect, it } from "vitest";
import { readCsv } from "../src/engine/csv";
import { LAST_ACTUAL } from "../src/engine/masterdata";
import { GROSS_ACCOUNTS, versionId } from "../src/engine/forecast";
import {
  LEVELS, MATERIALITY, amortizationOutlook, glLines, isMaterial, projectDrivers, varianceBy, varianceMap, varianceTotal, type DrillFilter,
} from "../src/engine/executive";
import { ASSUMPTIONS } from "../src/engine/forecast";
import { getModel } from "../web/src/model";
import { bandMonths, execCommentary, execHeadline, execKpis, execRows } from "../web/src/exec";

const cents = (v: string | undefined) => Math.round(Number(v) * 100);
const record = versionId(LAST_ACTUAL);

describe("executive layer", () => {
  const m = getModel();
  const rows = execRows();
  const budgetCsv = readCsv("data/fact_budget.csv");
  const forecastCsv = readCsv("data/fact_forecast.csv").filter((r) => r.version === record && GROSS_ACCOUNTS.has(r.account!));
  const allocatedCsv = readCsv("data/fact_allocated.csv");

  it("shows the full-year outlook as published actuals plus the published forecast of record, against the published budget", () => {
    for (const year of [2026, 2027]) {
      const y = String(year);
      const actual = allocatedCsv.filter((r) => r.period!.startsWith(y) && r.period! <= LAST_ACTUAL).reduce((s, r) => s + cents(r.final_usd), 0);
      const forecast = forecastCsv.filter((r) => r.period!.startsWith(y)).reduce((s, r) => s + cents(r.amount_usd), 0);
      const budget = budgetCsv.filter((r) => r.period!.startsWith(y)).reduce((s, r) => s + cents(r.amount_usd), 0);
      const h = execHeadline(year);
      expect(h.actual).toBe(actual);
      expect(h.forecast).toBe(forecast);
      expect(h.outlook).toBe(actual + forecast);
      expect(h.budget).toBe(budget);
      expect(h.variance).toBe(actual + forecast - budget);
    }
  });

  it("closes the gap with the published savings scenario and the published risks register", () => {
    const sc = readCsv("data/fact_scenario.csv").filter((r) => r.period!.startsWith("2027") && GROSS_ACCOUNTS.has(r.account!));
    const gross = (id: string) => sc.filter((r) => r.scenario === id).reduce((s, r) => s + cents(r.amount_usd), 0);
    const ro = readCsv("data/fact_risk_opportunity_months.csv").filter((r) => r.period!.startsWith("2027")).reduce((s, r) => s + cents(r.expected_usd), 0);
    const h = execHeadline(2027);
    expect(h.levers).toBe(gross("Savings") - gross("Base"));
    expect(h.netExpectedRo).toBe(ro);
    expect(h.remainingGap).toBe(h.variance + h.levers + h.netExpectedRo);
    expect(h.levers).toBeLessThan(0);
  });

  it("builds the P10-P90 range from a band file that matches the forecast of record", () => {
    const band = bandMonths();
    const byMonth = new Map<string, number>();
    for (const r of rows) if (!r.isActual) byMonth.set(r.period, (byMonth.get(r.period) ?? 0) + r.amountUsd);
    expect(band.length).toBe(byMonth.size);
    for (const b of band) expect(b.forecastUsd).toBe(byMonth.get(b.period));
    const h = execHeadline(2027);
    expect(h.p10).not.toBeNull();
    expect(h.p10!).toBeLessThanOrEqual(h.outlook);
    expect(h.p90!).toBeGreaterThanOrEqual(h.outlook);
  });

  it("adds up at every level of the drill-down, down to the GL lines", () => {
    const year = 2027;
    const filters: DrillFilter[] = [{}, { itFunction: "INF" }, { itFunction: "APP", portfolioId: "RTB-ERP" }, { account: "6400" }];
    for (const f of filters) {
      const total = varianceTotal(rows, m.data.budget, year, f);
      for (const level of LEVELS.filter((l) => !f[l])) {
        const parts = varianceBy(rows, m.data.budget, year, level, f);
        expect(parts.reduce((s, p) => s + p.outlook, 0)).toBe(total.outlook);
        expect(parts.reduce((s, p) => s + p.budget, 0)).toBe(total.budget);
      }
      expect(glLines(rows, year, f).reduce((s, l) => s + l.amountUsd, 0)).toBe(total.outlook);
    }
    const map = varianceMap(rows, m.data.budget, year);
    expect(map.reduce((s, c) => s + c.cell.variance, 0)).toBe(varianceTotal(rows, m.data.budget, year).variance);
  });

  it("flags a variance as material only above both 5% and $0.25M", () => {
    expect(isMaterial(MATERIALITY.usd + 1, 100 * MATERIALITY.usd)).toBe(false); // above $0.25M, below 5%
    expect(isMaterial(MATERIALITY.usd, 1)).toBe(false); // not above $0.25M
    expect(isMaterial(-(MATERIALITY.usd + 1), MATERIALITY.usd)).toBe(true);
    expect(isMaterial(MATERIALITY.usd + 1, 0)).toBe(true);
  });

  it("drafts commentary for every material account and rolls the rest into Other, adding up to the total", () => {
    for (const year of [2026, 2027]) {
      const drafts = execCommentary(year);
      const material = varianceBy(rows, m.data.budget, year, "account").filter((r) => r.material).map((r) => r.key).sort();
      expect(drafts.filter((d) => d.material).map((d) => d.key).sort()).toEqual(material);
      expect(drafts.reduce((s, d) => s + d.row.variance, 0)).toBe(execHeadline(year).variance);
      for (const d of drafts.filter((x) => x.material)) expect(d.draft).toContain(d.label);
    }
  });

  it("shows the IGCS amortization outlook equal to the published P&L postings", () => {
    const pl = readCsv("data/fact_pl_postings.csv");
    for (const a of amortizationOutlook(m.base.assets.plPostings, LAST_ACTUAL, [2025, 2026, 2027, 2028, 2029])) {
      const sumOf = (acct: string) => pl.filter((r) => r.account === acct && r.period!.startsWith(String(a.year))).reduce((s, r) => s + cents(r.amount_usd), 0);
      expect(a.capitalized).toBe(-sumOf("6900"));
      expect(a.amortization).toBe(sumOf("6810"));
      expect(a.impairment).toBe(sumOf("6820"));
    }
  });

  it("projects volumes with the forecast's own planning assumptions and computes every KPI for every year", () => {
    const projected = projectDrivers(m.data.drivers, LAST_ACTUAL, "2027-12");
    const last = m.data.drivers.find((d) => d.driver === "it_fte" && d.entity === "US01" && d.costCenter === "US01-INF" && d.period === LAST_ACTUAL)!;
    const next = projected.find((d) => d.driver === "it_fte" && d.entity === "US01" && d.costCenter === "US01-INF" && d.period === "2026-12")!;
    expect(next.value).toBeCloseTo(last.value * (1 + ASSUMPTIONS.fteGrowthPerYear) ** (1 / 12), 9);
    expect(projected.some((d) => d.driver === "contractors")).toBe(false);
    for (const k of execKpis()) for (const y of [2024, 2025, 2026, 2027]) expect(k.values[y], `${k.id} ${y}`).not.toBeNull();
    const perEmployee = execKpis().find((k) => k.id === "cost_per_employee")!;
    expect(perEmployee.values[2027]!).toBeGreaterThan(perEmployee.values[2026]!);
  });
});
