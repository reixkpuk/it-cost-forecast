import { useMemo, useState } from "react";
import { ACCOUNTS, ENGINE_ACCOUNTS, LAST_ACTUAL, LAST_FORECAST } from "../../../src/engine/masterdata";
import { periodRange } from "../../../src/engine/period";
import type { ScenarioResult } from "../../../src/engine/scenarios";
import {
  FORECAST_YEAR, TREND_FROM, actualEbitdaByMonth, budgetInYear, byAccount, ebitdaByMonth, getModel, yearFigures,
} from "../model";
import { downloadCsv, millions, monthLabel, pct, signedUsdM, usdM } from "../format";
import { useNarrow, type ChartTheme } from "../theme";
import { EChart } from "./EChart";
import { ChartCard, DataTable } from "./ChartCard";
import { StatTile } from "./StatTile";
import { bridgeOption, trendOption, type BridgeBar, type TrendSeries } from "./charts";
import { RiskCard } from "./RiskCard";

/** KPI tiles, the monthly trend, the profit bridge and the table by account for one scenario against the Base. */
export function ScenarioResultView({ result, theme }: { result: ScenarioResult; theme: ChartTheme }) {
  const m = getModel();
  const isBase = result.scenario.drivers.length === 0;
  const y = FORECAST_YEAR;
  const s = yearFigures(result, y);
  const b = yearFigures(m.base, y);
  const budget = budgetInYear(y);
  const ebitdaEffect = b.ebitdaCost - s.ebitdaCost;
  const ebitEffect = b.ebitCost - s.ebitCost;
  const gap = s.gross - budget;

  return (
    <>
      <div className="tiles">
        <StatTile
          label={`IT cost in EBITDA, FY${y}`}
          value={usdM(s.ebitdaCost)}
          delta={isBase ? "Forecast of record" : `${signedUsdM(s.ebitdaCost - b.ebitdaCost)} vs Base`}
          direction={isBase || s.ebitdaCost === b.ebitdaCost ? undefined : s.ebitdaCost > b.ebitdaCost ? "up" : "down"}
          tone={isBase ? "neutral" : s.ebitdaCost > b.ebitdaCost ? "bad" : s.ebitdaCost < b.ebitdaCost ? "good" : "neutral"}
        />
        <StatTile
          label={`EBITDA effect, FY${y}`}
          value={signedUsdM(ebitdaEffect)}
          delta={isBase ? "Base has no drivers" : ebitdaEffect > 0 ? "Profit up" : ebitdaEffect < 0 ? "Profit down" : "No change"}
          tone={ebitdaEffect > 0 ? "good" : ebitdaEffect < 0 ? "bad" : "neutral"}
        />
        <StatTile
          label={`EBIT effect, FY${y}`}
          value={signedUsdM(ebitEffect)}
          delta={signedUsdM(ebitEffect) !== signedUsdM(ebitdaEffect) ? "Differs from EBITDA through depreciation, amortization and impairment" : "Same as EBITDA"}
          tone={ebitEffect > 0 ? "good" : ebitEffect < 0 ? "bad" : "neutral"}
        />
        <StatTile
          label={`Gross IT cost vs budget, FY${y}`}
          value={usdM(s.gross)}
          delta={`${signedUsdM(gap)} (${pct(gap / budget)}) ${gap > 0 ? "over" : "under"} budget ${usdM(budget)}`}
          direction={gap > 0 ? "up" : "down"}
          tone={gap > 0 ? "bad" : "good"}
        />
      </div>
      <div className={isBase ? "" : "grid-2"}>
        <Trend result={result} theme={theme} isBase={isBase} />
        {!isBase && <Bridge result={result} theme={theme} />}
      </div>
      {isBase && <RiskCard />}
      <AccountTable result={result} isBase={isBase} />
    </>
  );
}

function Trend({ result, theme, isBase }: { result: ScenarioResult; theme: ChartTheme; isBase: boolean }) {
  const m = getModel();
  const months = periodRange(TREND_FROM, LAST_FORECAST);
  const { option, table } = useMemo(() => {
    const actual = actualEbitdaByMonth();
    const base = ebitdaByMonth(m.base.lines);
    const scen = ebitdaByMonth(result.lines);
    const baseValues = months.map((p) => (p <= LAST_ACTUAL ? actual.get(p) ?? null : base.get(p) ?? null));
    const series: TrendSeries[] = [{ name: isBase ? "Actual and Base forecast" : "Base", color: "series1", values: baseValues }];
    if (!isBase) {
      series.push({ name: result.scenario.name, color: "series2", values: months.map((p) => (p < LAST_ACTUAL ? null : p === LAST_ACTUAL ? actual.get(p) ?? null : scen.get(p) ?? null)) });
    }
    const header = ["Month", "Type", "Base (USD M)", ...(isBase ? [] : [`${result.scenario.name} (USD M)`])];
    const rows = months.map((p, i) => [
      monthLabel(p), p <= LAST_ACTUAL ? "Actual" : "Forecast", baseValues[i] === null ? "" : millions(baseValues[i]!),
      ...(isBase ? [] : [p <= LAST_ACTUAL ? "" : millions(scen.get(p) ?? 0)]),
    ]);
    return { option: trendOption(theme, months, series, LAST_ACTUAL), table: { header, rows, numeric: [2, 3], csvName: "it-cost-in-ebitda-by-month.csv" } };
  }, [result, theme, isBase]);
  return (
    <ChartCard title="IT cost in EBITDA by month" subtitle={`USD. Actuals to ${monthLabel(LAST_ACTUAL)}, then the forecast.`} table={table}>
      <EChart option={option} height={300} label={`Line chart of monthly IT cost in EBITDA, actuals and forecast${isBase ? "" : `, Base against ${result.scenario.name}`}.`} />
    </ChartCard>
  );
}

function Bridge({ result, theme }: { result: ScenarioResult; theme: ChartTheme }) {
  const steps = result.bridge.filter((b) => b.step > 0);
  const total = result.bridge.find((b) => b.step === 0)!;
  const years = useMemo(() => {
    const ys = new Set<number>([FORECAST_YEAR]);
    for (const b of result.bridge) for (const [k, v] of Object.entries(b.ebitEffectUsd)) if (v !== 0) ys.add(Number(k));
    return [...ys].filter((y) => y >= FORECAST_YEAR).sort();
  }, [result]);
  const [year, setYear] = useState(FORECAST_YEAR);
  const [measure, setMeasure] = useState<"EBITDA" | "EBIT">("EBITDA");
  const y = years.includes(year) ? year : FORECAST_YEAR;
  const pick = (b: (typeof result.bridge)[number]) => (measure === "EBITDA" ? b.ebitdaEffectUsd[y] : b.ebitEffectUsd[y]) ?? 0;
  const bars: BridgeBar[] = [...steps.map((b) => ({ label: `${b.step}. ${b.label}`, value: pick(b) })), { label: "Total effect", value: pick(total), total: true }];
  const narrow = useNarrow();
  const option = useMemo(() => bridgeOption(theme, bars, measure, narrow), [theme, JSON.stringify(bars), measure, narrow]);
  const table = {
    header: ["Step", "Driver", `${measure} effect FY${y} (USD M)`],
    rows: bars.map((b, i) => [b.total ? "" : i + 1, b.total ? "Total effect" : b.label.replace(/^\d+\. /, ""), (b.value / 1e8).toFixed(2)]),
    numeric: [2],
    csvName: `bridge-${measure.toLowerCase()}-fy${y}.csv`,
  };
  const controls = (
    <>
      <select aria-label="Profit measure" value={measure} onChange={(e) => setMeasure(e.target.value as "EBITDA" | "EBIT")}>
        <option>EBITDA</option>
        <option>EBIT</option>
      </select>
      <select aria-label="Year" value={y} onChange={(e) => setYear(Number(e.target.value))}>
        {years.map((v) => <option key={v} value={v}>FY{v}</option>)}
      </select>
      <span className="legend-keys"><span className="key up" />Profit up<span className="key down" />Profit down<span className="key total" />Total</span>
    </>
  );
  return (
    <ChartCard
      title={`${measure} bridge from the Base, FY${y}`}
      subtitle="USD. Each driver measured on its own, in the order applied."
      controls={controls}
      table={table}
    >
      <EChart option={option} height={Math.max(180, 56 * bars.length + 24)} label={`Bridge of the ${measure} effect by driver for FY${y}, total ${signedUsdM(pick(total))}.`} />
    </ChartCard>
  );
}

function AccountTable({ result, isBase }: { result: ScenarioResult; isBase: boolean }) {
  const m = getModel();
  const y = FORECAST_YEAR;
  const base = byAccount(m.base.lines, y);
  const scen = byAccount(result.lines, y);
  const ebitda = [...ACCOUNTS.filter((a) => a.code !== "6800"), ENGINE_ACCOUNTS[0]];
  const below = [ACCOUNTS.find((a) => a.code === "6800")!, ENGINE_ACCOUNTS[1], ENGINE_ACCOUNTS[2]];
  const row = (code: string, name: string) => {
    const bv = base.get(code) ?? 0;
    const sv = scen.get(code) ?? 0;
    return [code, name, usdM(bv), ...(isBase ? [] : [usdM(sv), signedUsdM(sv - bv)])];
  };
  const totalRow = (label: string, codes: string[]) => {
    const bv = codes.reduce((s, c) => s + (base.get(c) ?? 0), 0);
    const sv = codes.reduce((s, c) => s + (scen.get(c) ?? 0), 0);
    return ["", label, usdM(bv), ...(isBase ? [] : [usdM(sv), signedUsdM(sv - bv)])];
  };
  const ebitdaCodes = ebitda.map((a) => a.code);
  const allCodes = [...ebitdaCodes, ...below.map((a) => a.code)];
  const rows = [
    ...ebitda.map((a) => row(a.code, a.name)),
    totalRow("IT cost in EBITDA", ebitdaCodes),
    ...below.map((a) => row(a.code, a.name)),
    totalRow("IT cost in EBIT", allCodes),
  ];
  const header = ["Account", "Name", `Base FY${y}`, ...(isBase ? [] : [`${result.scenario.name} FY${y}`, "Change in cost"])];
  const csvRows = [...ebitda, ...below].map((a) => [a.code, a.name, millions(base.get(a.code) ?? 0), ...(isBase ? [] : [millions(scen.get(a.code) ?? 0), millions((scen.get(a.code) ?? 0) - (base.get(a.code) ?? 0))])]);
  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h3>FY{y} by account</h3>
          <p className="muted">USD. Cost is positive; capitalized own work (6900) is a credit.</p>
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" onClick={() => downloadCsv(`fy${y}-by-account.csv`, header.map((h) => (h === "Account" || h === "Name" ? h : `${h} (USD M)`)), csvRows)}>CSV</button>
        </div>
      </header>
      <DataTable header={header} rows={rows} numeric={[2, 3, 4]} csvName="" emphasize={(r) => r[0] === ""} />
    </section>
  );
}
