/**
 * Chart options. Form and marks follow the dataviz rules: one y-axis, 2px lines, bars at most 24px thick with
 * 4px rounded data ends, hairline solid grid, text in text colors only, a hover tooltip on every mark.
 */
import type { ChartOption } from "./EChart";
import type { ChartTheme } from "../theme";
import { millions, monthLabel, signedUsdM, usdM } from "../format";
import type { Period } from "../../../src/engine/period";
import type { Cents } from "../../../src/engine/money";

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

function base(t: ChartTheme) {
  return {
    backgroundColor: "transparent",
    textStyle: { fontFamily: FONT, color: t.text },
    animationDuration: 300,
    aria: { enabled: false },
    tooltip: {
      backgroundColor: t.surface,
      borderColor: t.axis,
      borderWidth: 1,
      textStyle: { color: t.text, fontFamily: FONT, fontSize: 12 },
      extraCssText: "box-shadow: 0 2px 8px rgba(0,0,0,0.12); border-radius: 6px;",
    },
  };
}

const axisLabel = (t: ChartTheme) => ({ color: t.textSecondary, fontSize: 11, fontFamily: FONT });

export interface TrendSeries {
  name: string;
  color: "series1" | "series2";
  /** One value per month; null where the series has no value. */
  values: (Cents | null)[];
}

/** Monthly line chart: actuals and forecast on one axis, with a dashed reference line at the last actual month. */
export function trendOption(t: ChartTheme, months: Period[], series: TrendSeries[], lastActual: Period): ChartOption {
  const showLegend = series.length > 1;
  return {
    ...base(t),
    grid: { left: 8, right: 24, top: showLegend ? 40 : 16, bottom: 8, containLabel: true },
    legend: showLegend
      ? { top: 0, left: 0, icon: "roundRect", itemWidth: 14, itemHeight: 3, textStyle: { color: t.textSecondary, fontSize: 12 } }
      : undefined,
    tooltip: {
      ...base(t).tooltip,
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: t.axis, width: 1 } },
      valueFormatter: (v: number | null) => (v === null || v === undefined ? "–" : usdM(v * 1e8)),
    },
    xAxis: {
      type: "category",
      data: months.map(monthLabel),
      boundaryGap: false,
      axisLine: { lineStyle: { color: t.axis } },
      axisTick: { show: false },
      axisLabel: { ...axisLabel(t), interval: "auto", hideOverlap: true },
    },
    yAxis: {
      type: "value",
      scale: true,
      splitNumber: 4,
      splitLine: { lineStyle: { color: t.grid, width: 1, type: "solid" } },
      axisLabel: { ...axisLabel(t), formatter: (v: number) => `$${v}M` },
    },
    series: series.map((s, i) => ({
      name: s.name,
      type: "line",
      data: s.values.map((v) => (v === null ? null : Number(millions(v)))),
      showSymbol: false,
      symbolSize: 8,
      lineStyle: { width: 2, color: t[s.color], cap: "round", join: "round" },
      itemStyle: { color: t[s.color], borderColor: t.surface, borderWidth: 2 },
      emphasis: { focus: "none" },
      z: 3 + i,
      markLine: i === 0
        ? {
          silent: true,
          symbol: "none",
          lineStyle: { color: t.textSecondary, width: 1.5, type: [6, 4] },
          label: { color: t.textSecondary, fontSize: 11, formatter: `Last actual ${monthLabel(lastActual)}`, position: "insideEndTop" },
          data: [{ xAxis: monthLabel(lastActual) }],
        }
        : undefined,
    })),
  };
}

export interface BridgeBar {
  label: string;
  /** Profit effect in USD cents (positive = profit up). */
  value: Cents;
  total?: boolean;
}

/**
 * Horizontal bridge (waterfall) of the profit effect, from zero: each driver floats from the running total,
 * blue when profit goes up and red when it goes down; the total starts at zero in neutral gray.
 */
export function bridgeOption(t: ChartTheme, bars: BridgeBar[], measure: string, narrow = false, positiveIsGood = true): ChartOption {
  let running = 0;
  const rows = bars.map((b) => {
    const start = b.total ? 0 : running;
    const end = b.total ? b.value : running + b.value;
    if (!b.total) running = end;
    return { ...b, start, end };
  });
  const toM = (c: Cents) => c / 100 / 1e6;
  const values = rows.flatMap((r) => [toM(r.start), toM(r.end)]);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  // Room for the value labels beyond the bar ends.
  const pad = (hi - lo) * (narrow ? 0.7 : 0.32) || 1;
  return {
    ...base(t),
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    tooltip: {
      ...base(t).tooltip,
      trigger: "item",
      formatter: (p: { dataIndex: number }) => {
        const r = rows[p.dataIndex]!;
        const effect = r.value === 0 ? "no effect" : `${signedUsdM(r.value, 2)} ${measure}`;
        return `<div style="max-width:280px;white-space:normal"><b>${escapeHtml(r.label)}</b><br/>${effect}${r.total ? "" : `<br/><span style="color:${t.textSecondary}">Running total ${signedUsdM(r.end, 2)}</span>`}</div>`;
      },
    },
    xAxis: {
      type: "value",
      min: Math.floor((lo - (lo < 0 ? pad : 0)) * 2) / 2,
      max: Math.ceil((hi + (hi > 0 ? pad : 0)) * 2) / 2,
      splitNumber: 4,
      splitLine: { lineStyle: { color: t.grid, width: 1, type: "solid" } },
      axisLabel: { ...axisLabel(t), showMaxLabel: false, formatter: (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.abs(v)}M` },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: rows.map((r) => r.label),
      axisLine: { lineStyle: { color: t.axis } },
      axisTick: { show: false },
      axisLabel: { ...axisLabel(t), color: t.text, width: narrow ? 96 : 220, overflow: "break", lineHeight: 14 },
    },
    series: [
      {
        type: "custom",
        encode: { x: [1, 2], y: 0 },
        data: rows.map((r, i) => [i, toM(r.start), toM(r.end)]),
        renderItem: (params: unknown, api: CustomApi) => {
          const i = api.value(0) as number;
          const r = rows[i]!;
          const [x0, yc] = api.coord([api.value(1), i]);
          const [x1] = api.coord([api.value(2), i]);
          const h = Math.min(24, (api.size([0, 1]) as number[])[1]! * 0.6);
          const left = Math.min(x0!, x1!);
          const width = Math.max(Math.abs(x1! - x0!), r.value === 0 ? 0 : 1);
          const goesRight = x1! >= x0!;
          const radius = width < 8 ? 0 : 4;
          const color = r.total ? t.neutral : (r.value >= 0) === positiveIsGood ? t.up : t.down;
          const label = r.value === 0 ? "no effect" : signedUsdM(r.value);
          const labelX = goesRight ? left + width + 6 : left - 6;
          return {
            type: "group",
            children: [
              {
                type: "rect",
                shape: { x: left, y: yc! - h / 2, width, height: h, r: goesRight ? [0, radius, radius, 0] : [radius, 0, 0, radius] },
                style: { fill: color },
              },
              {
                type: "text",
                style: {
                  x: labelX, y: yc!, text: label, fill: t.text, font: `12px ${FONT}`,
                  align: goesRight ? "left" : "right", verticalAlign: "middle",
                },
                silent: true,
              },
            ],
          };
        },
      },
    ],
  };
}

interface CustomApi {
  value: (dim: number) => number | string;
  coord: (v: (number | string)[]) => number[];
  size: (v: number[]) => number[] | number;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export interface VarianceBar {
  label: string;
  /** Outlook less budget in USD cents: positive = overspend (red), negative = underspend (blue). */
  value: Cents;
  material: boolean;
}

/** Horizontal bars of the variance to budget, diverging from zero; material variances carry a marker in the label. */
export function varianceBarOption(t: ChartTheme, bars: VarianceBar[], narrow = false): ChartOption {
  const vals = bars.map((b) => b.value / 100 / 1e6);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const pad = (hi - lo) * (narrow ? 0.5 : 0.25) || 1;
  return {
    ...base(t),
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    tooltip: {
      ...base(t).tooltip,
      trigger: "item",
      formatter: (p: { dataIndex: number }) => {
        const b = bars[p.dataIndex]!;
        return `<b>${escapeHtml(b.label)}</b><br/>${signedUsdM(b.value, 2)} against budget${b.material ? "<br/>Material: needs commentary" : ""}<br/><span style="color:${t.textSecondary}">Click to drill down</span>`;
      },
    },
    xAxis: {
      type: "value",
      min: Math.floor((lo - (lo < 0 ? pad : 0)) * 2) / 2,
      max: Math.ceil((hi + (hi > 0 ? pad : 0)) * 2) / 2,
      splitNumber: 4,
      splitLine: { lineStyle: { color: t.grid, width: 1, type: "solid" } },
      axisLabel: { ...axisLabel(t), showMaxLabel: false, formatter: (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.abs(v)}M` },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: bars.map((b) => (b.material ? `${b.label} ●` : b.label)),
      axisLine: { lineStyle: { color: t.axis } },
      axisTick: { show: false },
      axisLabel: { ...axisLabel(t), color: t.text, width: narrow ? 110 : 200, overflow: "break", lineHeight: 14 },
    },
    series: [
      {
        type: "bar",
        barMaxWidth: 24,
        cursor: "pointer",
        data: bars.map((b) => ({
          value: Number(millions(b.value)),
          itemStyle: { color: b.value > 0 ? t.down : t.up, borderRadius: b.value >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] },
          label: { position: b.value < 0 ? "left" : "right" },
        })),
        label: {
          show: true,
          color: t.text,
          fontSize: 12,
          formatter: (p: { dataIndex: number }) => signedUsdM(bars[p.dataIndex]!.value),
        },
      },
    ],
  };
}

export interface GroupedSeries {
  name: string;
  color: "series1" | "series2";
  values: Cents[];
}

/** Grouped vertical bars by category (for example capitalized against amortization by year). */
export function groupedBarOption(t: ChartTheme, categories: string[], series: GroupedSeries[]): ChartOption {
  return {
    ...base(t),
    grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 12, itemHeight: 12, textStyle: { color: t.textSecondary, fontSize: 12 } },
    tooltip: { ...base(t).tooltip, trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v: number) => usdM(v * 1e8) },
    xAxis: {
      type: "category",
      data: categories,
      axisLine: { lineStyle: { color: t.axis } },
      axisTick: { show: false },
      axisLabel: axisLabel(t),
    },
    yAxis: {
      type: "value",
      splitNumber: 4,
      splitLine: { lineStyle: { color: t.grid, width: 1, type: "solid" } },
      axisLabel: { ...axisLabel(t), formatter: (v: number) => `$${v}M` },
    },
    series: series.map((s) => ({
      name: s.name,
      type: "bar",
      barMaxWidth: 24,
      barGap: "20%",
      data: s.values.map((v) => Number(millions(v))),
      itemStyle: { color: t[s.color], borderRadius: [4, 4, 0, 0] },
    })),
  };
}
