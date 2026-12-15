import { useMemo } from "react";
import { LAST_ACTUAL } from "../../../src/engine/masterdata";
import { periodRange } from "../../../src/engine/period";
import { varianceBy, type DrillFilter } from "../../../src/engine/executive";
import { getModel } from "../model";
import { EXEC_YEARS, RECORD_VERSION, execAmortization, execCommentary, execFacts, execHeadline, execRows, type ExecYear } from "../exec";
import { ExplainCard } from "../components/ExplainCard";
import { millions, monthLabel, pct, signedUsdM, usdM } from "../format";
import { StatTile } from "../components/StatTile";
import { ChartCard } from "../components/ChartCard";
import { EChart } from "../components/EChart";
import { bridgeOption, groupedBarOption, trendOption, varianceBarOption } from "../components/charts";
import { RiskCard } from "../components/RiskCard";
import { CommentaryCard } from "../components/CommentaryCard";
import { YearSwitch } from "../components/YearSwitch";
import type { CommentaryBook, Role } from "../store";
import { useNarrow, type ChartTheme } from "../theme";

const TREND_MONTHS = periodRange("2026-01", "2027-12");

export function Summary({ startTour, theme, role, year, setYear, book, setBook, openDrill }: {
  startTour: () => void;
  theme: ChartTheme;
  role: Role;
  year: ExecYear;
  setYear: (y: ExecYear) => void;
  book: CommentaryBook;
  setBook: (b: CommentaryBook) => void;
  openDrill: (f: DrillFilter) => void;
}) {
  const narrow = useNarrow();
  const m = getModel();
  const h = execHeadline(year);
  const byFunction = useMemo(() => varianceBy(execRows(), m.data.budget, year, "itFunction").sort((a, b) => b.variance - a.variance), [year]);
  const drafts = execCommentary(year);
  const material = drafts.filter((d) => d.material);

  const monthly = useMemo(() => {
    const outlook = new Map<string, number>();
    const budget = new Map<string, number>();
    for (const r of execRows()) outlook.set(r.period, (outlook.get(r.period) ?? 0) + r.amountUsd);
    for (const b of m.data.budget) budget.set(b.period, (budget.get(b.period) ?? 0) + b.amountUsd);
    return { outlook: TREND_MONTHS.map((p) => outlook.get(p) ?? null), budget: TREND_MONTHS.map((p) => budget.get(p) ?? null) };
  }, []);

  const amort = execAmortization();
  const top = byFunction[0];
  const hasLevers = h.levers !== 0 || h.netExpectedRo !== 0;
  const messages = [
    `FY${year} outlook is ${usdM(h.outlook)}, ${usdM(Math.abs(h.variance))} (${pct(Math.abs(h.variancePct)).replace("+", "")}) ${h.variance > 0 ? "above" : "below"} budget. `
      + `Cost grows ${pct(h.growth)} on FY${year - 1}; the budget allowed ${pct(h.budgetGrowth)}.`,
    top && top.variance > 0
      ? `${top.label} is the largest overspend at ${signedUsdM(top.variance)}. ${material.length} account${material.length === 1 ? "" : "s"} ${material.length === 1 ? "is" : "are"} above materiality: ${material.map((d) => d.label.replace(/^\d+ /, "")).join(", ")}.`
      : "No IT function is above budget.",
    h.variance <= 0
      ? `The outlook is within budget${hasLevers ? `; savings levers (${signedUsdM(h.levers)}) and the expected risks and opportunities (${signedUsdM(h.netExpectedRo)}) would add headroom` : ""}.`
      : hasLevers
      ? `Savings levers would close ${usdM(-h.levers)} of the ${usdM(h.variance)} gap; with the expected risks and opportunities (${signedUsdM(h.netExpectedRo)}) ${usdM(h.remainingGap)} is still open.`
      : `No savings lever or register item falls in FY${year}: ${h.actual ? `${usdM(h.actual)} is already booked to ${monthLabel(LAST_ACTUAL)}` : "the year is all forecast"}.`,
  ];

  const gapBars = [
    { label: `Gap to budget, FY${year}`, value: h.variance },
    { label: "Savings levers (scenario)", value: h.levers },
    { label: "Risks and opportunities, expected", value: h.netExpectedRo },
    { label: "Gap still open", value: h.remainingGap, total: true },
  ];

  return (
    <div className="main exec">
      <section className="page-head">
        <div>
          <h2>Executive summary</h2>
          <p className="muted">Gross IT cost, full-year outlook: actuals to {monthLabel(LAST_ACTUAL)} plus the forecast of record {RECORD_VERSION}. Supports: close the gap to budget, fund or stop initiatives.</p>
        </div>
        <div className="head-actions">
          <button type="button" className="primary tour-btn" onClick={startTour}>Take the 2-minute tour</button>
          <YearSwitch years={EXEC_YEARS} year={year} setYear={setYear} />
        </div>
      </section>

      <div className="tiles three" data-tour="headline">
        <StatTile
          label={`Full-year outlook FY${year}`}
          value={usdM(h.outlook)}
          delta={`${pct(h.growth)} on FY${year - 1} (budget ${pct(h.budgetGrowth)})`}
          direction={h.growth >= 0 ? "up" : "down"}
          tone={h.growth > h.budgetGrowth ? "bad" : "good"}
          note={h.p10 !== null && h.p90 !== null
            ? <>P10–P90 {usdM(h.p10)} to {usdM(h.p90)} from the backtest (monthly bands added up, conservative){h.actual ? <>; {usdM(h.actual)} actual</> : null}</>
            : <>{usdM(h.actual)} actual + {usdM(h.forecast)} forecast</>}
        />
        <StatTile
          label="Outlook vs budget"
          value={signedUsdM(h.variance)}
          delta={`${pct(h.variancePct)} against ${usdM(h.budget)}`}
          direction={h.variance >= 0 ? "up" : "down"}
          tone={h.variance > 0 ? "bad" : "good"}
          note="Positive = overspend. Same basis as the budget: gross IT cost."
        />
        <StatTile
          label="Gap after levers and risks"
          value={usdM(h.remainingGap)}
          delta={hasLevers ? `Levers ${signedUsdM(h.levers)}, risks and opportunities ${signedUsdM(h.netExpectedRo)}` : "No levers in this year"}
          tone={h.remainingGap > 0 ? "bad" : "good"}
          note="Indicative: a lever and a register item may overlap."
        />
      </div>

      <section className="card messages" aria-label="Key messages">
        <h3>Key messages</h3>
        <ol>{messages.map((t, i) => <li key={i}>{t}</li>)}</ol>
      </section>

      <ExplainCard year={year} facts={execFacts(year)} />

      <div className="grid-2">
        <ChartCard
          title={`Outlook vs budget by IT function, FY${year}`}
          subtitle={<>Red = above budget. ● = material (above 5% and $0.25M). Click a bar to drill down.</>}
          table={{
            header: ["IT function", "Outlook", "Budget", "Variance", "Variance %", "Material"],
            rows: byFunction.map((r) => [r.label, usdM(r.outlook), usdM(r.budget), signedUsdM(r.variance), r.variancePct === null ? "–" : pct(r.variancePct), r.material ? "Yes" : ""]),
            numeric: [1, 2, 3, 4],
            csvName: `outlook-vs-budget-by-function-fy${year}.csv`,
            csvRows: byFunction.map((r) => [r.label, millions(r.outlook), millions(r.budget), millions(r.variance), r.variancePct === null ? "" : r.variancePct.toFixed(4), r.material ? "yes" : "no"]),
          }}
        >
          <EChart
            option={varianceBarOption(theme, byFunction.map((r) => ({ label: r.label, value: r.variance, material: r.material })), narrow)}
            height={300}
            label={`Variance to budget by IT function for FY${year}: ${byFunction.map((r) => `${r.label} ${signedUsdM(r.variance)}`).join(", ")}`}
            onClick={(i) => openDrill({ itFunction: byFunction[i]!.key })}
          />
        </ChartCard>
        <div data-tour="gap">
          <ChartCard
            title={`Closing the gap, FY${year}`}
            subtitle="From the gap to budget, what the savings levers scenario and the expected risks and opportunities change. Company total."
            table={{
              header: ["Step", "USD"],
              rows: gapBars.map((b) => [b.label, signedUsdM(b.value)]),
              numeric: [1],
              csvName: `gap-closure-fy${year}.csv`,
              csvRows: gapBars.map((b) => [b.label, millions(b.value)]),
            }}
          >
            <EChart option={bridgeOption(theme, gapBars, "on the gap", narrow, false)} height={300}
              label={`Gap closure for FY${year}: ${gapBars.map((b) => `${b.label} ${signedUsdM(b.value)}`).join(", ")}`} />
          </ChartCard>
        </div>
      </div>

      <ChartCard
        title="Monthly IT cost: outlook against budget"
        subtitle={`Actuals to ${monthLabel(LAST_ACTUAL)}, then the forecast of record. Gross IT cost, USD.`}
        table={{
          header: ["Month", "Outlook", "Budget", "Variance"],
          rows: TREND_MONTHS.map((p, i) => [monthLabel(p), usdM(monthly.outlook[i] ?? 0, 2), usdM(monthly.budget[i] ?? 0, 2), signedUsdM((monthly.outlook[i] ?? 0) - (monthly.budget[i] ?? 0), 2)]),
          numeric: [1, 2, 3],
          csvName: "monthly-outlook-vs-budget.csv",
          csvRows: TREND_MONTHS.map((p, i) => [p, millions(monthly.outlook[i] ?? 0), millions(monthly.budget[i] ?? 0)]),
        }}
      >
        <EChart
          option={trendOption(theme, TREND_MONTHS, [
            { name: "Outlook (actual, then forecast)", color: "series1", values: monthly.outlook },
            { name: "Budget", color: "series2", values: monthly.budget },
          ], LAST_ACTUAL)}
          height={260}
          label="Monthly gross IT cost from January 2026 to December 2027: outlook against budget"
        />
      </ChartCard>

      <div data-tour="commentary">
        <CommentaryCard year={year} drafts={drafts} role={role} book={book} setBook={setBook} openDrill={openDrill} />
      </div>

      <div className="grid-2">
        <ChartCard
          title="IGCS: capitalized against amortization"
          subtitle="Today's capitalized software becomes amortization over the next years. Outlook after 2027 from the asset register."
          table={{
            header: ["Year", "Capitalized", "Amortization", "Impairment", "Net EBIT effect (positive = cost)"],
            rows: amort.map((a) => [`${a.year}${a.isOutlook ? " (outlook)" : ""}`, usdM(a.capitalized), usdM(a.amortization), usdM(a.impairment), signedUsdM(a.netEbitEffect)]),
            numeric: [1, 2, 3, 4],
            csvName: "igcs-amortization-outlook.csv",
            csvRows: amort.map((a) => [a.year, millions(a.capitalized), millions(a.amortization), millions(a.impairment), millions(a.netEbitEffect)]),
          }}
        >
          <EChart
            option={groupedBarOption(theme, amort.map((a) => `${a.year}${a.isOutlook ? "*" : ""}`), [
              { name: "Capitalized (EBITDA relief)", color: "series1", values: amort.map((a) => a.capitalized) },
              { name: "Amortization and impairment (EBIT cost)", color: "series2", values: amort.map((a) => a.amortization + a.impairment) },
            ])}
            height={280}
            label={`IGCS capitalized against amortization by year: ${amort.map((a) => `${a.year} capitalized ${usdM(a.capitalized)}, amortization ${usdM(a.amortization + a.impairment)}`).join("; ")}`}
          />
          <p className="muted small">* Outlook. From 2026 amortization is larger than new capitalization: the EBITDA relief of earlier years now comes back as cost below EBITDA. In 2027 capitalization comes from the HR system until March and the approved pipeline (three next phases that go live in January 2028); the forecast holds no projects after 2027, so later years show amortization only.</p>
        </ChartCard>
        <RiskCard />
      </div>
    </div>
  );
}
