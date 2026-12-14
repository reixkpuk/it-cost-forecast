/**
 * Builds the Power BI report as a Power BI Project (PBIP): a TMDL semantic model and a PBIR report, both plain
 * text, that Power BI Desktop opens directly (File > Open > powerbi/ITCostForecast.pbip).
 *
 * Sources of truth, both reviewed: powerbi/queries.pq (tables, columns and types) and powerbi/measures.dax
 * (every measure). This script adds the date table, the selection tables (compare_version, message_line, walk_step,
 * gap_step, mix_basis, month_pick), a few Power Query steps, the relationships, the theme and the fourteen report pages.
 *
 *   npm run build:powerbi
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { LAST_ACTUAL } from "../src/engine/masterdata";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "powerbi");
const NAME = "ITCostForecast";
const MODEL_DIR = join(OUT, `${NAME}.SemanticModel`);
const REPORT_DIR = join(OUT, `${NAME}.Report`);
const BASE_URL = "https://raw.githubusercontent.com/reixkpuk/it-cost-forecast/main/data/";
const SCHEMA = "https://developer.microsoft.com/json-schemas/fabric";
const V = { visual: "2.4.0", page: "2.0.0", report: "3.0.0" };
/** The base theme as Power BI Desktop (Nov 2026) writes it; the custom theme on top only overrides it. */
const BASE_THEME = "Fluent2-CY26SU11";
const THEME_VERSION = { visual: "2.15.0", report: "3.4.0", page: "2.3.1" };

// ---------------------------------------------------------------------------------------------
// Semantic model
// ---------------------------------------------------------------------------------------------

type MType = "type text" | "type number" | "type date" | "type logical" | "Int64.Type";
const DATA_TYPE: Record<MType, string> = {
  "type text": "string", "type number": "double", "type date": "dateTime", "type logical": "boolean", "Int64.Type": "int64",
};

interface ColumnDef { name: string; type: MType; hidden?: boolean; sortBy?: string; /** DAX: a calculated column. */ expression?: string }

interface TableDef {
  name: string;
  /** The CSV in data/ that the table loads (fnLoadCsv). Empty for a table built in Power Query alone. */
  file: string;
  columns: ColumnDef[];
  /** Named Power Query steps after Source; the last one is the result. */
  steps?: [string, string][];
  /** Columns the steps add. */
  extraColumns?: ColumnDef[];
  /** The whole Power Query expression, for a table that is not one CSV (selection tables). */
  m?: string;
}

/** Tables from queries.pq: `// ---- name ----` followed by `fnLoadCsv("file.csv", {{"col", type}, ...})`. */
function readQueries(): TableDef[] {
  const text = readFileSync(join(OUT, "queries.pq"), "utf8");
  const out: TableDef[] = [];
  for (const m of text.matchAll(/\/\/ ---- (\w+)[^\n]*----\r?\nfnLoadCsv\("([^"]+)", \{(.*)\}\)/g)) {
    const columns = [...m[3]!.matchAll(/\{"([^"]+)", (type text|type number|type date|type logical|Int64\.Type)\}/g)]
      .map((c) => ({ name: c[1]!, type: c[2] as MType }));
    out.push({ name: m[1]!, file: m[2]!, columns });
  }
  return out;
}

interface MeasureDef {
  name: string;
  expression: string;
  description: string;
  folder: string;
  /** From a "// format: ..." line above the measure. */
  format?: string;
}

/** Measures from measures.dax: `Name = expression`, the comment lines above it as the description. */
function readMeasures(): MeasureDef[] {
  const lines = readFileSync(join(OUT, "measures.dax"), "utf8").split(/\r?\n/);
  const out: MeasureDef[] = [];
  let folder = "Actuals and budget";
  let comments: string[] = [];
  let format: string | undefined;
  let current: MeasureDef | null = null;
  let skipping = false;
  const isStart = (l: string) => {
    const m = /^([A-Za-z][^=]*?) =(?:\s|$)/.exec(l);
    return m && !m[1]!.includes("[") && !/^(VAR|RETURN|IF|CALCULATE|DIVIDE|SUM|AVERAGEX|TOTALYTD)\b/.test(m[1]!) ? m[1]!.trim() : null;
  };
  const finish = () => {
    if (current) out.push({ ...current, expression: current.expression.trimEnd() });
    current = null;
  };
  for (const line of lines) {
    if (skipping) { if (line.trim() === "") skipping = false; continue; }
    if (line.startsWith("DimDate =")) { skipping = true; continue; }
    const section = /^\/\/ =+ (.+?) =+$/.exec(line);
    if (section) { finish(); folder = section[1]!; comments = []; format = undefined; continue; }
    const directive = /^\/\/ format: (.+)$/.exec(line);
    if (directive) { finish(); format = directive[1]!.trim(); continue; }
    if (line.startsWith("//")) { finish(); comments.push(line.replace(/^\/\/\s?/, "")); continue; }
    if (line.trim() === "") { finish(); comments = []; format = undefined; continue; }
    const name = isStart(line);
    if (name) {
      finish();
      let first = line.slice(line.indexOf(" =") + 2).trim();
      let note = "";
      const c = first.indexOf("//");
      if (c >= 0) { note = first.slice(c + 2).trim(); first = first.slice(0, c).trim(); }
      const sentence = note ? `${note[0]!.toUpperCase()}${note.slice(1)}${/[.!?]$/.test(note) ? "" : "."}` : "";
      const description = [...comments, sentence].filter(Boolean).join(" ");
      current = { name, expression: first ? `${first}\n` : "", description, folder, format };
      comments = [];
      format = undefined;
      continue;
    }
    if (!current) throw new Error(`measures.dax: "${line.trim()}" is outside any measure (a blank line or column-0 comment ended the one above)`);
    current.expression += `${line}\n`;
  }
  finish();
  // A comment or blank line at column 0 ends a measure, so a body cut short must fail here, not in Power BI.
  const body = (e: string) => e.replace(/"[^"]*"/g, '""').replace(/\/\/.*$/gm, "");
  for (const m of out) {
    const e = body(m.expression);
    const depth = [...e].reduce((d, ch) => d + (ch === "(" ? 1 : ch === ")" ? -1 : 0), 0);
    if (depth !== 0 || (/\bVAR\b/.test(e) && !/\bRETURN\b/.test(e))) {
      throw new Error(`Measure "${m.name}" looks cut short: indent comment lines inside a measure and keep it free of blank lines`);
    }
  }
  return out;
}

const quote = (n: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);
const indent = (text: string, tabs: number) => text.split("\n").map((l) => (l.trim() ? "\t".repeat(tabs) + l : "")).join("\n");

/** Money in whole dollars (visuals show it in $M through display units); changes carry a sign; ratios in %;
 * text measures have no format. Power BI visuals ignore the ",," scaling of a format string, hence display units. */
const MONEY = "\\$#,0";
const SIGNED_MONEY = "+\\$#,0;-\\$#,0;\\$0";
const TEXT_MEASURE = /(Cycle|Compare To|Header|Text|Title|Color|Shade|Message|Status|Data As Of|Gap Closure)$|^(Title|Message|Scope) /;

function formatOf(m: MeasureDef): string | undefined {
  if (m.format) return m.format;
  const n = m.name;
  if (TEXT_MEASURE.test(n)) return undefined;
  const signed = /\bvs\b|Variance|Movement|Walk|Gap|Effect|Difference|R&O|Levers|Growth|Error/.test(n);
  if (n.endsWith("%") || /WAPE|Rate$/.test(n)) return signed ? "+0.0%;-0.0%;0.0%" : "0.0%";
  if (n === "Keys Pending Review" || n === "Employees (avg)") return "#,0";
  return signed ? SIGNED_MONEY : MONEY;
}

const SUM_COLUMNS = /(_usd|_lc|^value$)/;
/** Register amounts carry no sign: the signed measures (R&O Amount USD, Net Expected R&O USD) replace them. */
const UNSIGNED = new Set(["log_risks_opportunities.amount_usd", "log_risks_opportunities.expected_value_usd"]);

function tableTmdl(t: TableDef): string {
  const cols = [...t.columns, ...(t.extraColumns ?? [])];
  const out = [`table ${quote(t.name)}`, ""];
  for (const c of cols) {
    const unsigned = UNSIGNED.has(`${t.name}.${c.name}`);
    const numeric = c.type === "type number" && SUM_COLUMNS.test(c.name) && !unsigned;
    out.push(c.expression ? `\tcolumn ${quote(c.name)} = ${c.expression}` : `\tcolumn ${quote(c.name)}`);
    out.push(`\t\tdataType: ${DATA_TYPE[c.type]}`);
    // Keys that point to a dimension are hidden: users slice by the dimension, as in a star schema.
    if (c.hidden || unsigned || RELATIONSHIPS.some(([ft, fc]) => ft === t.name && fc === c.name)) out.push("\t\tisHidden");
    if (c.type === "type number") out.push(`\t\tformatString: ${/share|probability|wape|bias/.test(c.name) ? "0.0%" : "#,0.00"}`);
    if (c.type === "type date") out.push("\t\tformatString: yyyy-mm-dd");
    if (c.type === "Int64.Type") out.push("\t\tformatString: 0");
    out.push(`\t\tsummarizeBy: ${numeric ? "sum" : "none"}`);
    if (!c.expression) out.push(`\t\tsourceColumn: ${c.name}`);
    if (c.sortBy) out.push(`\t\tsortByColumn: ${quote(c.sortBy)}`);
    out.push("");
  }
  let m = t.m;
  if (!m) {
    const types = `{${t.columns.map((c) => `{"${c.name}", ${c.type}}`).join(", ")}}`;
    const steps: [string, string][] = [["Source", `fnLoadCsv("${t.file}", ${types})`], ...(t.steps ?? [])];
    m = ["let", ...steps.map(([n, e], i) => `    ${n} = ${e}${i < steps.length - 1 ? "," : ""}`), "in", `    ${steps.at(-1)![0]}`].join("\n");
  }
  out.push(`\tpartition ${quote(t.name)} = m`, "\t\tmode: import", "\t\tsource =");
  out.push(indent(m, 3), "");
  return out.join("\n");
}

/** Tables built in Power Query alone: the choices behind the slicers and the steps of the waterfalls. */
const SELECTION_TABLES: TableDef[] = [
  {
    name: "compare_version",
    file: "",
    columns: [{ name: "compare_to", type: "type text", sortBy: "sort" }, { name: "sort", type: "Int64.Type", hidden: true }],
    m: `let
    Versions = fnLoadCsv("dim_forecast_version.csv", {{"version", type text}, {"date", type date}}),
    Sorted = Table.Sort(Versions, {{"date", Order.Descending}}),
    Fixed = #table(type table [compare_to = text, sort = Int64.Type], {{"Previous cycle", 1}, {"Budget", 2}}),
    Cycles = Table.FromRecords(List.Transform(List.Positions(Sorted[version]), (i) => [compare_to = Sorted[version]{i}, sort = 3 + i]), type table [compare_to = text, sort = Int64.Type]),
    Result = Table.Combine({Fixed, Cycles})
in
    Result`,
  },
  {
    name: "message_line",
    file: "",
    columns: [{ name: "topic", type: "type text", sortBy: "sort" }, { name: "sort", type: "Int64.Type", hidden: true }],
    m: `let
    Source = #table(type table [topic = text, sort = Int64.Type], {{"Outlook", 1}, {"Change", 2}, {"Gap closure", 3}})
in
    Source`,
  },
  {
    name: "walk_step",
    file: "",
    columns: [
      { name: "step", type: "type text", sortBy: "sort" }, { name: "sort", type: "Int64.Type", hidden: true },
      { name: "kind", type: "type text", hidden: true }, { name: "pl_group", type: "type text", hidden: true },
    ],
    m: `let
    Source = #table(type table [step = text, sort = Int64.Type, kind = text, pl_group = text], {
        {"Actual months", 1, "actuals", null},
        {"People", 2, "forecast", "People"},
        {"Software", 3, "forecast", "Software"},
        {"Infrastructure", 4, "forecast", "Infrastructure"},
        {"Services", 5, "forecast", "Services"},
        {"Depreciation", 6, "forecast", "Depreciation and amortization"},
        {"FX", 7, "fx", null}
    })
in
    Source`,
  },
  {
    name: "gap_step",
    file: "",
    columns: [{ name: "step", type: "type text", sortBy: "sort" }, { name: "sort", type: "Int64.Type", hidden: true }, { name: "kind", type: "type text", hidden: true }],
    m: `let
    Source = #table(type table [step = text, sort = Int64.Type, kind = text], {
        {"Gap to budget", 1, "gap"},
        {"Savings levers", 2, "levers"},
        {"Risks and opportunities (expected)", 3, "ro"}
    })
in
    Source`,
  },
  {
    // The month slicer of the division detail pages: closed months only, latest first (the first item is the default).
    name: "month_pick",
    file: "",
    columns: [
      { name: "month", type: "type text", sortBy: "sort" }, { name: "month_start", type: "type date", hidden: true },
      { name: "sort", type: "Int64.Type", hidden: true },
    ],
    m: `let
    Periods = Table.SelectColumns(fnLoadCsv("dim_period.csv", {{"date", type date}, {"is_actual", type logical}}), {"date", "is_actual"}),
    Closed = Table.SelectRows(Periods, each [is_actual] = true and [date] >= #date(2024, 1, 1)),
    Sorted = Table.Sort(Closed, {{"date", Order.Descending}}),
    Labeled = Table.AddColumn(Sorted, "month", each Date.ToText([date], "MMM yyyy", "en-US"), type text),
    Renamed = Table.RenameColumns(Labeled, {{"date", "month_start"}}),
    Indexed = Table.AddIndexColumn(Renamed, "sort", 1, 1, Int64.Type),
    Result = Table.SelectColumns(Indexed, {"month", "month_start", "sort"})
in
    Result`,
  },
  {
    name: "mix_basis",
    file: "",
    columns: [
      { name: "basis", type: "type text", sortBy: "sort" }, { name: "sort", type: "Int64.Type", hidden: true },
      { name: "kind", type: "type text", hidden: true }, { name: "year", type: "Int64.Type", hidden: true },
    ],
    m: `let
    Source = #table(type table [basis = text, sort = Int64.Type, kind = text, year = Int64.Type], {
        {"FY2025 actual", 1, "actual", 2025},
        {"FY2026 landing", 2, "outlook", 2026},
        {"FY2027 outlook", 3, "outlook", 2027},
        {"FY2027 budget", 4, "budget", 2027}
    })
in
    Source`,
  },
];

/** Power Query steps added to tables loaded from queries.pq. */
function addSteps(tables: TableDef[]) {
  const t = (name: string) => tables.find((x) => x.name === name)!;
  // Waterfall axis: "1. Cloud usage ..." sorts the drivers in the order they were applied.
  t("fact_scenario_bridge").steps = [["Labeled", 'Table.AddColumn(Source, "step_label", each Text.From([step]) & ". " & [label], type text)']];
  t("fact_scenario_bridge").extraColumns = [{ name: "step_label", type: "type text" }];
  // The forecast at budget rates too (constant currency), so the cycle walk can split out FX translation. A DAX
  // column, not a merge in Power Query: a query that reads two files would make Power BI ask for privacy levels.
  t("fact_forecast").extraColumns = [{
    name: "amount_usd_budget_rate",
    type: "type number",
    hidden: true,
    expression: "ROUND ( DIVIDE ( fact_forecast[amount_lc], LOOKUPVALUE ( fact_fx_rates[budget_rate], fact_fx_rates[currency], fact_forecast[currency], fact_fx_rates[period], fact_forecast[period] ) ), 2 )",
  }];
  // Short cycle names for chart axes ("Nov 26"), in date order: the full names would turn the axis labels sideways.
  t("dim_forecast_version").steps = [["Labeled", 'Table.AddColumn(Source, "cycle_label", each Date.ToText([date], "MMM yy", "en-US"), type text)']];
  t("dim_forecast_version").extraColumns = [{ name: "cycle_label", type: "type text", sortBy: "date" }];
  // Scenarios in their own order (Base, Upside, Downside, Savings levers), not alphabetical.
  t("dim_scenario").columns.find((c) => c.name === "name")!.sortBy = "sort_order";
  t("dim_portfolio").steps = [["Typed", 'Table.ReplaceValue(Source, each [type], each if [portfolio_id] = "UNALLOC" then "Unallocated" else [type], Replacer.ReplaceValue, {"type"})']];
}

const DIM_DATE = `table DimDate
\tdataCategory: Time

\tcolumn Date
\t\tdataType: dateTime
\t\tisKey
\t\tformatString: yyyy-mm-dd
\t\tsummarizeBy: none
\t\tsourceColumn: Date

\tcolumn Year
\t\tdataType: int64
\t\tformatString: 0
\t\tsummarizeBy: none
\t\tsourceColumn: Year

\tcolumn Quarter
\t\tdataType: string
\t\tsummarizeBy: none
\t\tsourceColumn: Quarter

\tcolumn 'Month No'
\t\tdataType: int64
\t\tformatString: 0
\t\tsummarizeBy: none
\t\tsourceColumn: Month No

\tcolumn Month
\t\tdataType: string
\t\tsummarizeBy: none
\t\tsourceColumn: Month
\t\tsortByColumn: 'Month No'

\tcolumn 'Month Start'
\t\tdataType: dateTime
\t\tformatString: mmm yyyy
\t\tsummarizeBy: none
\t\tsourceColumn: Month Start

\tcolumn Period
\t\tdataType: string
\t\tsummarizeBy: none
\t\tsourceColumn: Period

\tcolumn IsActual
\t\tdataType: boolean
\t\tsummarizeBy: none
\t\tsourceColumn: IsActual

\tcolumn 'Month AF'
\t\tdataType: string
\t\tsummarizeBy: none
\t\tsourceColumn: Month AF
\t\tsortByColumn: 'Month No'

\tpartition DimDate = m
\t\tmode: import
\t\tsource =
${indent(`let
    Periods = fnLoadCsv("dim_period.csv", {{"period", type text}, {"date", type date}, {"year", Int64.Type}, {"quarter", type text}, {"month", Int64.Type}, {"is_actual", type logical}}),
    FirstDate = List.Min(Periods[date]),
    LastDate = Date.EndOfMonth(List.Max(Periods[date])),
    LastActual = Date.EndOfMonth(List.Max(Table.SelectRows(Periods, each [is_actual] = true)[date])),
    Dates = List.Dates(FirstDate, Duration.Days(LastDate - FirstDate) + 1, #duration(1, 0, 0, 0)),
    Base = Table.FromList(Dates, Splitter.SplitByNothing(), type table [Date = date]),
    AddYear = Table.AddColumn(Base, "Year", each Date.Year([Date]), Int64.Type),
    AddQuarter = Table.AddColumn(AddYear, "Quarter", each "Q" & Text.From(Date.QuarterOfYear([Date])), type text),
    AddMonthNo = Table.AddColumn(AddQuarter, "Month No", each Date.Month([Date]), Int64.Type),
    AddMonth = Table.AddColumn(AddMonthNo, "Month", each Date.ToText([Date], "MMM", "en-US"), type text),
    AddMonthStart = Table.AddColumn(AddMonth, "Month Start", each Date.StartOfMonth([Date]), type date),
    AddPeriod = Table.AddColumn(AddMonthStart, "Period", each Date.ToText([Date], "yyyy-MM", "en-US"), type text),
    AddIsActual = Table.AddColumn(AddPeriod, "IsActual", each [Date] <= LastActual, type logical),
    // Matrix columns of the detail pages: "Nov A" for an actual month, "Dec F" for a forecast month.
    AddMonthAF = Table.AddColumn(AddIsActual, "Month AF", each [Month] & (if [IsActual] then " A" else " F"), type text)
in
    AddMonthAF`, 3)}
`;

function measuresTmdl(measures: MeasureDef[]): string {
  const out = ["table _Measures", ""];
  for (const m of measures) {
    if (m.description) out.push(...wrap(m.description).map((l) => `\t/// ${l}`));
    const exprLines = m.expression.trim().split("\n");
    if (exprLines.length === 1) out.push(`\tmeasure ${quote(m.name)} = ${exprLines[0]}`);
    else out.push(`\tmeasure ${quote(m.name)} =`, indent(m.expression.trim(), 3));
    const fmt = formatOf(m);
    if (fmt) out.push(`\t\tformatString: ${fmt}`);
    out.push(`\t\tdisplayFolder: ${m.folder}`, "");
  }
  out.push("\tcolumn Measures", "\t\tdataType: string", "\t\tisHidden", "\t\tsummarizeBy: none", "\t\tsourceColumn: Measures", "");
  out.push("\tpartition _Measures = m", "\t\tmode: import", "\t\tsource =", indent(`let\n    Source = #table(type table [Measures = text], {})\nin\n    Source`, 3), "");
  return out.join("\n");
}

function wrap(text: string, width = 110): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > width) { lines.push(cur.trim()); cur = w; } else cur += ` ${w}`;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines;
}

/** Many-to-one relationships, single direction: [from table, from column, to table, to column]. */
const RELATIONSHIPS: [string, string, string, string][] = [
  ...["fact_allocated", "fact_budget", "fact_gl_source", "fact_recon_exceptions", "control_totals", "fact_capitalization", "fact_asset_rollforward",
    "fact_pl_postings", "fact_showback", "fact_allocation_keys", "fact_forecast", "fact_forecast_methods", "fact_forecast_band", "fact_version_accuracy",
    "fact_scenario", "fact_risk_opportunity_months"].map((t): [string, string, string, string] => [t, "date", "DimDate", "Date"]),
  ...["fact_allocated", "fact_budget", "fact_gl_source", "control_totals", "fact_capitalization", "fact_pl_postings", "fact_forecast", "fact_forecast_methods",
    "fact_version_accuracy", "fact_scenario"].map((t): [string, string, string, string] => [t, "entity", "dim_entity", "entity"]),
  ...["fact_allocated", "fact_budget", "fact_gl_source", "fact_capitalization", "fact_pl_postings", "fact_forecast", "fact_forecast_methods", "fact_forecast_accuracy",
    "fact_version_accuracy", "fact_scenario"].map((t): [string, string, string, string] => [t, "account", "dim_account", "account"]),
  ...["fact_allocated", "fact_budget", "fact_gl_source", "fact_forecast"].map((t): [string, string, string, string] => [t, "cost_center", "dim_cost_center", "cost_center"]),
  ...["fact_allocated", "fact_budget", "fact_capitalization", "fact_pl_postings", "fact_showback", "fact_forecast"].map((t): [string, string, string, string] => [t, "portfolio_id", "dim_portfolio", "portfolio_id"]),
  ["fact_capitalization", "asset_id", "dim_asset", "asset_id"],
  ["fact_asset_rollforward", "asset_id", "dim_asset", "asset_id"],
  ["fact_showback", "business_unit", "dim_business_unit", "business_unit"],
  ["fact_allocation_keys", "business_unit", "dim_business_unit", "business_unit"],
  ["fact_division_share", "date", "DimDate", "Date"],
  ["fact_division_share", "portfolio_id", "dim_portfolio", "portfolio_id"],
  ["fact_division_share", "business_unit", "dim_business_unit", "business_unit"],
  ["fact_forecast", "version", "dim_forecast_version", "version"],
  ["fact_version_accuracy", "version", "dim_forecast_version", "version"],
  ["fact_scenario", "scenario", "dim_scenario", "scenario"],
  ["fact_scenario_bridge", "scenario", "dim_scenario", "scenario"],
  ["fact_risk_opportunity_months", "item_id", "log_risks_opportunities", "item_id"],
];

function buildModel(tables: TableDef[], measures: MeasureDef[]) {
  const files: Record<string, string> = {};
  files["definition.pbism"] = json({ $schema: `${SCHEMA}/item/semanticModel/definitionProperties/1.0.0/schema.json`, version: "4.0", settings: {} });
  files[".platform"] = json({
    $schema: `${SCHEMA}/gitIntegration/platformProperties/2.0.0/schema.json`,
    metadata: { type: "SemanticModel", displayName: NAME },
    config: { version: "2.0", logicalId: "6f1c2b0e-4d1a-4c55-9a2e-3e1f0b7d9a11" },
  });
  files["definition/database.tmdl"] = "database\n\tcompatibilityLevel: 1600\n";
  const names = ["DimDate", ...tables.map((t) => t.name), "_Measures"];
  files["definition/model.tmdl"] = [
    "model Model",
    "\tculture: en-US",
    "\tdefaultPowerBIDataSourceVersion: powerBI_V3",
    "\tsourceQueryCulture: en-US",
    "\tdataAccessOptions",
    "\t\tlegacyRedirects",
    "\t\treturnErrorValuesAsNull",
    "",
    "\tannotation __PBI_TimeIntelligenceEnabled = 0",
    "",
    ...names.map((n) => `ref table ${quote(n)}`),
    "",
  ].join("\n");
  files["definition/expressions.tmdl"] = [
    `expression BaseUrl = "${BASE_URL}" meta [IsParameterQuery = true, Type = "Text", IsParameterQueryRequired = true]`,
    "\tannotation PBI_ResultType = Text",
    "",
    "/// Loads one CSV from the repository's data folder and sets the column types (en-US number format).",
    "expression fnLoadCsv =",
    indent(`(fileName as text, types as list) as table =>
let
    Source = Csv.Document(Web.Contents(BaseUrl, [RelativePath = fileName]), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
    Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars = true]),
    Typed = Table.TransformColumnTypes(Promoted, types, "en-US")
in
    Typed`, 2),
    "\tannotation PBI_ResultType = Function",
    "",
  ].join("\n");
  files["definition/relationships.tmdl"] = RELATIONSHIPS.map(([ft, fc, tt, tc]) =>
    `relationship ${ft}_${fc}_${tt}\n\tfromColumn: ${quote(ft)}.${quote(fc)}\n\ttoColumn: ${quote(tt)}.${quote(tc)}\n`).join("\n");
  files["definition/tables/DimDate.tmdl"] = DIM_DATE;
  for (const t of tables) files[`definition/tables/${t.name}.tmdl`] = tableTmdl(t);
  files["definition/tables/_Measures.tmdl"] = measuresTmdl(measures);
  return files;
}

// ---------------------------------------------------------------------------------------------
// Report (PBIR)
// ---------------------------------------------------------------------------------------------

type Field = { kind: "column" | "measure"; table: string; name: string; label?: string };
const col = (table: string, name: string, label?: string): Field => ({ kind: "column", table, name, label });
const mea = (name: string, label?: string): Field => ({ kind: "measure", table: "_Measures", name, label });

const lit = (v: string | number | boolean) =>
  ({ expr: { Literal: { Value: typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "number" ? `${v}D` : String(v) } } });

function fieldExpr(f: Field) {
  const source = { Expression: { SourceRef: { Entity: f.table } }, Property: f.name };
  return f.kind === "measure" ? { Measure: source } : { Column: source };
}

const queryRef = (f: Field) => `${f.table}.${f.name}`;

function projection(f: Field) {
  return {
    field: fieldExpr(f),
    queryRef: queryRef(f),
    nativeQueryRef: f.name,
    ...(f.label ? { displayName: f.label } : {}),
  };
}

type Value = string | number | boolean;
interface FilterSpec { table: string; column: string; values: Value[]; locked?: boolean; exclude?: boolean; measure?: boolean }

/** A literal in a filter: text in quotes, whole numbers as Int64 (the Year columns), booleans as is. */
const filterLiteral = (v: Value) =>
  ({ Literal: { Value: typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "number" ? `${v}L` : String(v) } });

function filterCondition(f: FilterSpec) {
  const inCondition = { In: { Expressions: [{ Column: { Expression: { SourceRef: { Source: "t" } }, Property: f.column } }], Values: f.values.map((v) => [filterLiteral(v)]) } };
  return { Version: 2, From: [{ Name: "t", Entity: f.table, Type: 0 }], Where: [{ Condition: f.exclude ? { Not: { Expression: inCondition } } : inCondition }] };
}

function filterContainer(name: string, f: FilterSpec) {
  // A measure filter keeps the rows where the measure equals the (one) value: a visual-level filter on a flag.
  if (f.measure) {
    const ref = (src: object) => ({ Measure: { Expression: { SourceRef: src }, Property: f.column } });
    return {
      name,
      field: ref({ Entity: f.table }),
      type: "Advanced",
      filter: {
        Version: 2,
        From: [{ Name: "m", Entity: f.table, Type: 0 }],
        Where: [{ Condition: { Comparison: { ComparisonKind: 0, Left: ref({ Source: "m" }), Right: filterLiteral(f.values[0]!) } } }],
      },
      howCreated: "User",
    };
  }
  return {
    name,
    field: { Column: { Expression: { SourceRef: { Entity: f.table } }, Property: f.column } },
    type: "Categorical",
    filter: filterCondition(f),
    howCreated: "User",
    ...(f.locked ? { isLockedInViewMode: true } : {}),
  };
}

interface Box { x: number; y: number; w: number; h: number }

interface VisualSpec {
  type: string;
  box: Box;
  /** Short id, unique on the page; the visual's name is `<page id>_<id>`. */
  id?: string;
  roles?: Record<string, Field[]>;
  /** A fixed title, or a text measure for a title that follows the slicers. */
  title?: string | Field;
  objects?: Record<string, unknown[]>;
  /** Container formatting (title, background, border, padding) on top of the title. */
  container?: Record<string, Record<string, unknown>>;
  filters?: FilterSpec[];
  /** Explicit sort, so Power BI does not fall back to its default (often by value). */
  sort?: { field: Field; direction: "Ascending" | "Descending" }[];
  /** Slicers in the same sync group keep one selection across pages. */
  sync?: string;
  /** Ids of visuals on the page whose selection must not filter this one (slicers, mostly). */
  noFilterFrom?: string[];
  /** Tables: show money to the cent instead of in $M (control totals). */
  exact?: boolean;
  /** Tables: money in $K instead of $M (the detail pages for division finance managers). */
  thousands?: boolean;
  /** Tables: column widths in pixels, by query reference (table.field). */
  widths?: Record<string, number>;
  /** Draw a white card under the visual in the background image (default: charts, tables, matrices, KPI cards). */
  card?: boolean;
  /** KPI cards: colour of the stripe along the card's top edge. */
  stripe?: string;
}

interface PageSpec {
  id: string;
  name: string;
  title: string;
  subtitle: string;
  /** Cycle pages get the synced Cycle, Compare to and Year slicers and the cycle header. */
  cycle?: boolean;
  /** One line under the title on pages without the cycle header: the scope of the page. */
  scope?: string;
  /** A text measure for that line instead of fixed text, when the scope follows the Forecast cycle slicer. */
  scopeMeasure?: string;
  filters?: FilterSpec[];
  visuals: VisualSpec[];
}

// Layout (UX spec 2026-12-14): a navy rail on the left (0-184), content from x 200 to 1264 on a 1280 x 720 page.
// Rows: title y14, subtitle y42, context strip y64, KPI cards y96-184, content y196-676, footer y688.
// A generated background image per page draws the rail, the cards and their shadows; visuals sit on top, transparent.
const X0 = 200;
const CW = 1064;
const TOP = 196;
const BOTTOM = 676;
const H = BOTTOM - TOP;

// Colours: blue = actuals and the selected cycle (lighter blue = forecast months), orange = the comparison,
// grey dashed = budget; red and green only for cost above or below a reference, always with an arrow or a sign.
const INK = "#172033";
const MUTED = "#566176";
const LABEL = "#374151";
const BLUE = "#1D5FD1";
const LIGHT_BLUE = "#5B8DEF";
const ORANGE = "#D2561A";
const GRAY = "#6B7280";
const RED = "#B93A4C";
const GREEN = "#1F7A55";
const NAVY = "#1D3F7A";
const TEAL = "#0B7A70";
const CANVAS = "#ECEFF4";
const RAIL = "#0F1B33";
const STRIPE = { primary: BLUE, compare: ORANGE, budget: GRAY, neutral: "#CBD3DF" } as const;
type Role = keyof typeof STRIPE;

const color = (hex: string) => ({ solid: { color: lit(hex) } });
const colorBy = (measure: string) => ({ solid: { color: { expr: fieldExpr(mea(measure)) } } });
const everyPoint = { data: [{ dataViewWildcard: { matchingOption: 1 } }] };

/** Series colours (and dashes) of a line, column or combo chart, by measure. */
function seriesStyle(series: [Field, string, ("dashed" | "dotted")?][]) {
  const dashed = series.filter((s) => s[2]);
  return {
    dataPoint: series.map(([f, hex]) => ({ properties: { fill: color(hex) }, selector: { metadata: queryRef(f) } })),
    ...(dashed.length ? { lineStyles: dashed.map(([f, , style]) => ({ properties: { lineStyle: lit(style!), strokeWidth: lit(1.5) }, selector: { metadata: queryRef(f) } })) } : {}),
  };
}

/** Colour of one value of a legend (series) column. */
const seriesValueColor = (f: Field, value: string, hex: string) => ({
  properties: { fill: color(hex) },
  selector: { data: [{ scopeId: { Comparison: { ComparisonKind: 0, Left: fieldExpr(f), Right: { Literal: { Value: `'${value}'` } } } } }] },
});

/** Bars coloured by a colour measure (one colour per bar). */
const barColorBy = (measure: string) => ({ dataPoint: [{ properties: { fill: colorBy(measure) }, selector: everyPoint }] });

/** Table or matrix: font colour of one value column from a colour measure. */
const fontColorBy = (column: Field, measure: string) =>
  ({ properties: { fontColor: colorBy(measure) }, selector: { ...everyPoint, metadata: queryRef(column) } });

/** Show values in $M with one decimal (display units 1,000,000). */
const MILLIONS = { labelDisplayUnits: lit(1000000), labelPrecision: lit(1) };
const THOUSANDS = { labelDisplayUnits: lit(1000), labelPrecision: lit(0) };
const LABEL_STYLE = { show: lit(true), color: color(LABEL), fontSize: lit(8), ...MILLIONS };
const dataLabels = { labels: [{ properties: LABEL_STYLE }] };
const isMoney = (f: Field) => f.kind === "measure" && f.name.endsWith("USD");
/** Data labels on every series but one (a flat budget line needs no label at every point). */
const labelsExcept = (f: Field) => ({ labels: [...dataLabels.labels, { properties: { showSeries: lit(false) }, selector: { metadata: queryRef(f) } }] });
const noLegend = { legend: [{ properties: { show: lit(false) } }] };

/** A labelled bar chart: the labels carry the numbers, so no value axis or gridlines; room for long category names. */
const labelledBars = (margin: number) => ({
  labels: [{ properties: { ...LABEL_STYLE, labelPosition: lit("OutsideEnd") } }],
  valueAxis: [{ properties: { show: lit(false), gridlineShow: lit(false) } }],
  categoryAxis: [{ properties: { maxMarginFactor: lit(margin), innerPadding: lit(35) } }],
  ...noLegend,
});

// Waterfalls of cost: an increase is bad (red), a decrease good (green). No legend: the colours explain themselves.
const costWaterfall = {
  sentimentColors: [{ properties: { increaseFill: color(RED), decreaseFill: color(GREEN), totalFill: color(NAVY) } }],
  labels: [{ properties: { ...LABEL_STYLE, labelPosition: lit("OutsideEnd") } }],
  ...noLegend,
};

const FOOTNOTE = "Example Inc is an imagined company: all data is generated.  Amounts in USD, $M = millions.  Gross IT cost = before capitalizing internal software (IGCS), the budget basis.";

const NO_PADDING = { padding: { top: lit(0), bottom: lit(0), left: lit(0), right: lit(0) } };
/** Tight padding for one-line text (context strip, footer). */
const TIGHT = { padding: { top: lit(2), bottom: lit(0), left: lit(10), right: lit(10) } };

function textbox(box: Box, paragraphs: { text: string; size: number; bold?: boolean; color: string }[], id?: string, container?: VisualSpec["container"]): VisualSpec {
  return {
    type: "textbox",
    box,
    id,
    container,
    objects: {
      general: [{
        properties: {
          paragraphs: paragraphs.map((p) => ({
            textRuns: [{ value: p.text, textStyle: { fontSize: `${p.size}pt`, color: p.color, ...(p.bold ? { fontWeight: "bold" } : {}) } }],
          })),
        },
      }],
    },
  };
}

interface KpiItem {
  f: Field;
  label: string;
  /** The context line under the value (shown as the field's display name). */
  note: string;
  role?: Role;
  colorBy?: string;
  size?: number;
  filters?: FilterSpec[];
}

/** KPI card: label on top, the value large, a short context line under it; a coloured stripe in the background image. */
function kpi(box: Box, it: KpiItem): VisualSpec {
  return {
    type: "card",
    box,
    roles: { Values: [{ ...it.f, label: it.note }] },
    title: it.label,
    stripe: STRIPE[it.role ?? "neutral"],
    // One line only: a wrapped label pushes the value out of the card.
    container: { title: { fontSize: lit(9), fontColor: color(MUTED), titleWrap: lit(false), alignment: lit("center") }, padding: { top: lit(10), bottom: lit(2), left: lit(10), right: lit(10) } },
    objects: {
      labels: [{ properties: { fontSize: lit(it.size ?? 18), fontFamily: lit("Segoe UI Semibold"), ...(isMoney(it.f) ? MILLIONS : { labelDisplayUnits: lit(1) }), color: it.colorBy ? colorBy(it.colorBy) : color(INK) } }],
      categoryLabels: [{ properties: { show: lit(true), fontSize: lit(8), color: color(MUTED) } }],
    },
    filters: it.filters,
  };
}

/** A row of KPI cards across the content width. */
function kpiRow(items: KpiItem[], y = 96, h = 88): VisualSpec[] {
  const gap = 12;
  const w = (CW - gap * (items.length - 1)) / items.length;
  // About 6.2 px a character at 9 pt and 5.4 px at 8 pt, less 20 px padding: longer text would not fit on one line.
  const max = Math.floor((w - 20) / 6.2);
  const maxNote = Math.floor((w - 20) / 5.4);
  for (const it of items) {
    if (it.label.length > max) throw new Error(`KPI label "${it.label}" is longer than ${max} characters`);
    if (it.note.length > maxNote) throw new Error(`KPI note "${it.note}" is longer than ${maxNote} characters`);
  }
  return items.map((it, i) => kpi({ x: X0 + i * (w + gap), y, w, h }, it));
}

function dropdown(box: Box, f: Field, opts: { id: string; initial?: Value; sync?: string; filters?: FilterSpec[]; descending?: boolean; multi?: boolean }): VisualSpec {
  return {
    type: "slicer",
    id: opts.id,
    box,
    roles: { Values: [f] },
    sync: opts.sync,
    filters: opts.filters,
    sort: opts.descending ? [{ field: f, direction: "Descending" }] : undefined,
    container: {
      background: { show: lit(true), color: color("#FFFFFF"), transparency: lit(0) },
      border: { show: lit(true), color: color("#D9DFE8"), radius: lit(8) },
      padding: { top: lit(4), bottom: lit(2), left: lit(10), right: lit(8) },
    },
    objects: {
      data: [{ properties: { mode: lit("Dropdown") } }],
      // Single choice where the page needs one value (cycle, year, scenario); filters start with everything.
      selection: [{ properties: opts.multi ? { selectAllCheckboxEnabled: lit(true) } : { strictSingleSelect: lit(true) } }],
      header: [{ properties: { show: lit(true), fontColor: color(MUTED), textSize: lit(8), fontFamily: lit("Segoe UI") } }],
      items: [{ properties: { fontColor: color(INK), textSize: lit(9), outline: lit("None") } }],
      ...(opts.initial !== undefined ? { general: [{ properties: { filter: { filter: filterCondition({ table: f.table, column: f.name, values: [opts.initial] }) } } }] } : {}),
    },
  };
}

/** Slicer boxes in the header row, right-aligned: the first one is the leftmost. */
const slicerBox = (i: number, of: number, w = 148): Box => ({ x: 1264 - (of - i) * w - (of - 1 - i) * 8, y: 4, w, h: 56 });

/** The version of record: the default of every Forecast cycle slicer. */
const RECORD_CYCLE = `FC-${LAST_ACTUAL}`;

/** The Forecast cycle slicer. Synced on every page that follows it, so a cycle picked on one page holds on all;
 * `recordOnly` pages (scenarios, risks and opportunities) are built on the version of record and show only it. */
const cycleSlicer = (box: Box, opts: { recordOnly?: boolean } = {}): VisualSpec =>
  opts.recordOnly
    ? dropdown(box, col("dim_forecast_version", "version", "Forecast cycle"), { id: "slicer_cycle", initial: RECORD_CYCLE, filters: [{ table: "dim_forecast_version", column: "version", values: [RECORD_CYCLE] }] })
    : dropdown(box, col("dim_forecast_version", "version", "Forecast cycle"), { id: "slicer_cycle", initial: RECORD_CYCLE, sync: "cycle", descending: true });

/** The synced slicers of the cycle pages: which cycle, compared with what, which year. */
const cycleSlicers = (): VisualSpec[] => [
  cycleSlicer(slicerBox(0, 3)),
  dropdown(slicerBox(1, 3), col("compare_version", "compare_to", "Compare to"), { id: "slicer_compare", initial: "Previous cycle", sync: "compare" }),
  dropdown(slicerBox(2, 3), col("DimDate", "Year", "Year"), { id: "slicer_year", initial: 2027, sync: "year", filters: [{ table: "DimDate", column: "Year", values: [2026, 2027] }] }),
];

/** "Nov 2026": the last closed month, the default of the Month slicer. */
const LAST_MONTH = new Date(`${LAST_ACTUAL}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** Synced slicers of the division detail pages, right-aligned in the order given. */
function detailSlicers(which: ("cycle" | "month" | "year" | "division" | "type" | "function")[], w = 148): VisualSpec[] {
  const make = (k: (typeof which)[number], i: number): VisualSpec => {
    const box = slicerBox(i, which.length, w);
    switch (k) {
      case "cycle": return cycleSlicer(box);
      case "month": return dropdown(box, col("month_pick", "month", "Month"), { id: "slicer_month", initial: LAST_MONTH, sync: "month" });
      case "year": return dropdown(box, col("DimDate", "Year", "Year"), { id: "slicer_detail_year", initial: Number(LAST_ACTUAL.slice(0, 4)), sync: "detail_year", filters: [{ table: "DimDate", column: "Year", values: [2026, 2027] }] });
      case "division": return dropdown(box, col("dim_business_unit", "name", "Division"), { id: "slicer_division", sync: "division", multi: true });
      case "type": return dropdown(box, col("dim_portfolio", "type", "Investment type"), { id: "slicer_investment", sync: "investment", multi: true });
      case "function": return dropdown(box, col("dim_cost_center", "it_function", "IT function"), { id: "slicer_function", sync: "function", multi: true });
    }
  };
  return which.map(make);
}

const STRIP: Box = { x: 208, y: 64, w: 1050, h: 26 };

/** One-line strip under the title, from a text measure: the cycle header on cycle pages, the scope elsewhere. */
const cycleStrip = (measure = "Cycle Header", id = "cycle_header", ink = "#1F3A68"): VisualSpec => ({
  type: "multiRowCard",
  id,
  box: STRIP,
  roles: { Values: [mea(measure, measure === "Cycle Header" ? "Cycle" : "Scope")] },
  container: { title: { show: lit(false) }, padding: { top: lit(0), bottom: lit(0), left: lit(6), right: lit(0) } },
  objects: {
    // A multi-row card shows a single text field as its card title.
    cardTitle: [{ properties: { fontSize: lit(9), color: color(ink), fontFamily: lit("Segoe UI") } }],
    dataLabels: [{ properties: { fontSize: lit(9), color: color(ink) } }],
    categoryLabels: [{ properties: { show: lit(false) } }],
    card: [{ properties: { barShow: lit(false) } }],
  },
});

// Navigation: eleven buttons in four groups; the background image draws the icons and the selected pill.
const NAV_GROUPS: [string, number][] = [["FORECAST", 84], ["DECISIONS", 212], ["COST BASE", 306], ["CONTROLS", 468], ["DIVISION DETAIL", 568]];
const NAV_Y = [102, 136, 170, 230, 264, 324, 358, 392, 426, 486, 520, 586, 620, 654];
const NAV_LABEL: Record<string, string> = { p05_risks: "Risks & opportunities" };

/** The chrome every page shares: brand, navigation, title, context strip, footer. */
function chrome(p: PageSpec): VisualSpec[] {
  const pageSlicers = p.cycle ? cycleSlicers() : p.visuals.filter((v) => v.type === "slicer");
  const left = Math.min(1264, ...pageSlicers.map((v) => v.box.x));
  const titleW = left - X0 - 12;
  // About 5.6 px a character at 9 pt and 10 px at 16 pt bold: a longer line wraps and shows a scrollbar.
  if (p.subtitle.length * 5.6 > titleW) throw new Error(`${p.name}: subtitle is too long for ${titleW} px`);
  if (p.title.length * 10 > titleW) throw new Error(`${p.name}: title is too long for ${titleW} px`);
  const out: VisualSpec[] = [
    textbox({ x: 56, y: 18, w: 124, h: 40 }, [
      { text: "Example Inc", size: 11, bold: true, color: "#FFFFFF" },
      { text: "IT cost forecast", size: 8, color: "#C5CEDD" },
    ], "brand", NO_PADDING),
    ...NAV_GROUPS.map(([label, y], i) => textbox({ x: 20, y, w: 150, h: 16 }, [{ text: label, size: 7, bold: true, color: "#8C9AB3" }], `nav_group_${i + 1}`, NO_PADDING)),
    // Labels first, buttons on top: a click lands on the button.
    ...PAGES.map((target, i) => {
      const selected = target.id === p.id;
      return textbox({ x: 44, y: NAV_Y[i]! + 7, w: 130, h: 18 }, [
        { text: NAV_LABEL[target.id] ?? target.name, size: 9, bold: selected, color: selected ? "#FFFFFF" : "#C5CEDD" },
      ], `nav_label_${String(i + 1).padStart(2, "0")}`, NO_PADDING);
    }),
    ...PAGES.map((target, i): VisualSpec => {
      return {
        type: "actionButton",
        id: `nav_${String(i + 1).padStart(2, "0")}`,
        box: { x: 8, y: NAV_Y[i]!, w: 168, h: 32 },
        card: false,
        container: {
          visualLink: { show: lit(true), type: lit("PageNavigation"), navigationSection: lit(target.id) },
          general: { altText: lit(`Go to ${target.name}`) },
          padding: { top: lit(0), bottom: lit(0), left: lit(0), right: lit(0) },
        },
        objects: {
          icon: [{ properties: { show: lit(false) } }],
          outline: [{ properties: { show: lit(false) } }],
          fill: [{ properties: { show: lit(false) } }, { properties: { show: lit(true), fillColor: color("#FFFFFF"), transparency: lit(92) }, selector: { id: "hover" } }],
          // The label is a textbox under the button: button text sits too low to line up with the icons.
          text: [{ properties: { show: lit(false) } }],
        },
      };
    }),
    textbox({ x: X0, y: 14, w: titleW, h: 30 }, [{ text: p.title, size: 16, bold: true, color: INK }], "title", NO_PADDING),
    textbox({ x: X0, y: 42, w: titleW, h: 20 }, [{ text: p.subtitle, size: 9, color: MUTED }], "subtitle", NO_PADDING),
  ];
  if (p.cycle) out.push(cycleStrip(), ...pageSlicers);
  else if (p.scopeMeasure) out.push(cycleStrip(p.scopeMeasure, "scope", MUTED));
  else if (p.scope) out.push(textbox(STRIP, [{ text: p.scope, size: 9, color: MUTED }], "scope", { padding: { top: lit(4), bottom: lit(0), left: lit(6), right: lit(6) } }));
  out.push(textbox({ x: X0, y: 688, w: CW, h: 20 }, [{ text: FOOTNOTE, size: 8, color: MUTED }], "footer", TIGHT));
  return out;
}

/** Visuals that sit on a white card in the background image. */
const onCard = (v: VisualSpec) => v.card ?? !["textbox", "slicer", "actionButton", "multiRowCard", "pageNavigator"].includes(v.type);

// Nav icons, 16 x 16, stroked: one per page in page order.
const ICONS: string[] = [
  '<rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.5"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1.5"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1.5"/><rect x="9" y="9" width="5.5" height="5.5" rx="1.5"/>',
  '<rect x="1.5" y="3" width="13" height="11.5" rx="2"/><path d="M5 1.5v3M11 1.5v3M1.5 7h13"/>',
  '<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M12.4 1.2v3.3H9.1"/>',
  '<path d="M8 15V9M8 9L3.5 3.5M8 9l4.5-5.5M3 6.5V3h3.5M13 6.5V3H9.5"/>',
  '<path d="M8 1.8L15 14H1z"/><path d="M8 6v3.6"/><circle cx="8" cy="11.8" r="0.4"/>',
  '<circle cx="8" cy="8" r="6.5"/><path d="M8 8V1.5M8 8h6.5"/>',
  '<path d="M3 14.5V9M8 14.5V5M13 14.5V7.5"/><path d="M1 3.5h14" stroke-dasharray="1.5 2"/>',
  '<path d="M5.5 4L1.5 8l4 4M10.5 4l4 4-4 4"/>',
  '<circle cx="5.5" cy="5" r="2.2"/><circle cx="11.2" cy="5.6" r="1.9"/><path d="M1.5 14c0-2.5 1.8-4 4-4s4 1.5 4 4M10 10.2c.4-.1.8-.2 1.2-.2 2 0 3.3 1.4 3.3 3.8"/>',
  '<circle cx="8" cy="8" r="6.5"/><circle cx="8" cy="8" r="3.5"/><circle cx="8" cy="8" r="0.6"/>',
  '<circle cx="8" cy="8" r="6.5"/><path d="M5 8.2l2 2 4-4.2"/>',
  '<rect x="2" y="9" width="3" height="5.5" rx="0.5"/><rect x="6.5" y="6" width="3" height="8.5" rx="0.5"/><rect x="11" y="3" width="3" height="11.5" rx="0.5"/>',
  '<rect x="6" y="1.5" width="4" height="3.5" rx="1"/><rect x="1.5" y="11" width="4" height="3.5" rx="1"/><rect x="10.5" y="11" width="4" height="3.5" rx="1"/><path d="M8 5v3M3.5 11V8h9v3"/>',
  '<rect x="1.5" y="2" width="13" height="12" rx="1.5"/><path d="M1.5 6h13M1.5 10h13M6 2v12"/>',
];

/** The page's background image as SVG (rendered to PNG by scripts/render-powerbi-backgrounds.ts). */
function backgroundSvg(p: PageSpec, visuals: VisualSpec[]): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  const cards = visuals.filter(onCard).map((v) => {
    const { x, y, w, h } = v.box;
    const card = `<rect x="${r(x)}" y="${y}" width="${r(w)}" height="${h}" rx="10" fill="#FFFFFF" stroke="#DDE2EA" filter="url(#shadow)"/>`;
    return v.stripe ? `${card}<rect x="${r(x + 10)}" y="${y}" width="${r(w - 20)}" height="3" rx="1.5" fill="${v.stripe}"/>` : card;
  });
  const sel = PAGES.findIndex((x) => x.id === p.id);
  const icons = PAGES.map((_, i) => `<g transform="translate(20 ${NAV_Y[i]! + 8})" stroke="${i === sel ? "#FFFFFF" : "#8C9AB3"}">${ICONS[i]}</g>`);
  const strip = p.cycle
    ? `<rect x="200" y="64" width="1064" height="26" rx="6" fill="#EAF1FD"/><rect x="200" y="64" width="3" height="26" fill="${BLUE}"/>`
    : `<rect x="200" y="64" width="1064" height="26" rx="6" fill="#EEF1F5"/>`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">',
    '<defs><filter id="shadow" x="-5%" y="-5%" width="110%" height="120%"><feDropShadow dx="0" dy="1" stdDeviation="1" flood-color="#0F1B33" flood-opacity="0.08"/><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0F1B33" flood-opacity="0.08"/></filter></defs>',
    `<rect width="1280" height="720" fill="${CANVAS}"/>`,
    `<rect width="184" height="720" fill="${RAIL}"/>`,
    '<rect x="16" y="68" width="152" height="1" fill="#22304D"/>',
    `<rect x="20" y="20" width="28" height="28" rx="7" fill="${BLUE}"/><g fill="#FFFFFF"><rect x="25" y="32" width="4" height="8" rx="1"/><rect x="32" y="27" width="4" height="13" rx="1"/><rect x="39" y="22" width="4" height="18" rx="1"/></g>`,
    `<rect x="8" y="${NAV_Y[sel]}" width="168" height="32" rx="8" fill="#1E2D4A"/><rect x="8" y="${NAV_Y[sel]! + 6}" width="3" height="20" rx="1.5" fill="${LIGHT_BLUE}"/>`,
    `<g fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${icons.join("")}</g>`,
    strip,
    ...cards,
    "</svg>",
    "",
  ].join("\n");
}

const PAGES: PageSpec[] = [
  {
    id: "p01_summary",
    name: "Executive summary",
    title: "IT cost outlook: executive summary",
    subtitle: "Where the full year lands against budget, what changed and how the gap closes.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Full-year outlook", note: "gross IT cost", role: "primary" },
        { f: mea("Outlook vs Budget USD"), label: "Outlook vs budget", note: "+ = above budget", role: "budget", colorBy: "Gap Color" },
        { f: mea("Outlook vs Budget %"), label: "Outlook vs budget %", note: "of budget", role: "budget", colorBy: "Gap Color" },
        { f: mea("Movement vs Compare USD"), label: "Change vs comparison", note: "vs Compare to", role: "compare", colorBy: "Movement Color" },
        { f: mea("Outlook Growth %"), label: "Growth on prior year", note: "outlook on prior year" },
        { f: mea("Remaining Gap USD"), label: "Gap after levers, R&O", note: "still open" },
      ]),
      {
        // The column header ("Key messages") is the title: a tableEx header cannot be hidden.
        type: "tableEx", id: "messages", box: { x: X0, y: TOP, w: CW, h: 140 },
        roles: { Values: [col("message_line", "topic", "Key messages"), mea("Key Message", " ")] },
        sort: [{ field: col("message_line", "topic"), direction: "Ascending" }],
        widths: { "message_line.topic": 110, "_Measures.Key Message": 920 },
        objects: {
          columnHeaders: [{ properties: { show: lit(false) } }],
          values: [{ properties: { wordWrap: lit(true), fontSize: lit(9) } }, { properties: { fontColor: color(INK), fontFamily: lit("Segoe UI Semibold") }, selector: { metadata: "message_line.topic" } }],
          total: [{ properties: { totals: lit(false) } }],
          grid: [{ properties: { gridHorizontal: lit(false), rowPadding: lit(2) } }],
        },
      },
      {
        type: "waterfallChart", id: "gap_closure", box: { x: X0, y: 348, w: 346, h: BOTTOM - 348 }, title: mea("Title Gap Closure"), container: { title: { titleWrap: lit(true) } },
        roles: { Category: [col("gap_step", "step", "Step")], Y: [mea("Gap Step Value USD", "Effect on the gap")] },
        sort: [{ field: col("gap_step", "step"), direction: "Ascending" }],
        objects: { ...costWaterfall, categoryAxis: [{ properties: { fontSize: lit(8) } }] },
      },
      {
        type: "clusteredBarChart", id: "gap_by_group", box: { x: X0 + 358, y: 348, w: 346, h: BOTTOM - 348 }, title: "Outlook vs budget by P&L group",
        roles: { Category: [col("dim_account", "pl_group", "P&L group")], Y: [mea("Outlook vs Budget USD", "Outlook vs budget")] },
        sort: [{ field: mea("Outlook vs Budget USD"), direction: "Descending" }],
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        objects: { ...barColorBy("Gap Color"), ...labelledBars(50) },
      },
      {
        type: "lineChart", id: "evolution", box: { x: X0 + 716, y: 348, w: 348, h: BOTTOM - 348 }, title: mea("Title Evolution"), container: { title: { titleWrap: lit(true) } },
        roles: { Category: [col("dim_forecast_version", "cycle_label", "Cycle")], Y: [mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget")] },
        sort: [{ field: col("dim_forecast_version", "cycle_label"), direction: "Ascending" }],
        noFilterFrom: ["slicer_cycle"],
        objects: { ...seriesStyle([[mea("Outlook Gross USD"), BLUE], [mea("Budget USD"), GRAY, "dashed"]]), ...labelsExcept(mea("Budget USD")) },
      },
    ],
  },
  {
    id: "p02_outlook",
    name: "Full-year outlook",
    title: "Full-year outlook against budget",
    subtitle: "Actuals to the cutoff plus the cycle's forecast, by month and by account.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Outlook, gross IT cost", note: "actuals + forecast", role: "primary" },
        { f: mea("Budget USD"), label: "Budget", note: "full-year budget", role: "budget" },
        { f: mea("Outlook vs Budget USD"), label: "Outlook vs budget", note: "+ = above budget", role: "budget", colorBy: "Gap Color" },
        { f: mea("Compare Outlook USD"), label: "Comparison outlook", note: "the Compare to cycle", role: "compare" },
        { f: mea("Outlook Range Text"), label: "Likely range", note: "P10 to P90", size: 14 },
      ]),
      {
        type: "lineStackedColumnComboChart", id: "by_month", box: { x: X0, y: TOP, w: 582, h: H }, title: mea("Title Outlook Chart"),
        roles: {
          Category: [col("DimDate", "Month Start", "Month")],
          Y: [mea("Cycle Actuals USD", "Actuals"), mea("Forecast Gross USD", "Forecast")],
          Y2: [mea("Budget USD", "Budget"), mea("Compare Outlook USD", "Comparison")],
        },
        objects: {
          ...seriesStyle([[mea("Cycle Actuals USD"), BLUE], [mea("Forecast Gross USD"), LIGHT_BLUE], [mea("Budget USD"), GRAY, "dashed"], [mea("Compare Outlook USD"), ORANGE]]),
          valueAxis: [{ properties: { secShow: lit(false) } }],
          categoryAxis: [{ properties: { innerPadding: lit(30) } }],
        },
      },
      {
        type: "tableEx", id: "by_account", box: { x: X0 + 594, y: TOP, w: 470, h: H }, title: "Where the gap comes from, by account",
        roles: {
          Values: [col("dim_account", "name", "Account"), mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget"), mea("Outlook vs Budget USD", "vs budget"), mea("Movement vs Compare USD", "vs comparison")],
        },
        sort: [{ field: mea("Outlook vs Budget USD"), direction: "Descending" }],
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        widths: { "dim_account.name": 150, "_Measures.Outlook Gross USD": 64, "_Measures.Budget USD": 64, "_Measures.Outlook vs Budget USD": 72, "_Measures.Movement vs Compare USD": 86 },
        objects: { values: [fontColorBy(mea("Outlook vs Budget USD"), "Gap Color"), fontColorBy(mea("Movement vs Compare USD"), "Movement Color")], grid: [{ properties: { rowPadding: lit(8) } }] },
      },
    ],
  },
  {
    id: "p03_cycles",
    name: "Forecast cycles",
    title: "Forecast cycles: how the outlook moves",
    subtitle: "FP&A locks a cycle every month. The walk explains the change.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Outlook, selected cycle", note: "selected cycle", role: "primary" },
        { f: mea("Compare Outlook USD"), label: "Outlook, comparison", note: "Compare to", role: "compare" },
        { f: mea("Movement vs Compare USD"), label: "Change", note: "selected vs comparison", colorBy: "Movement Color" },
        { f: mea("Movement vs Compare %"), label: "Change %", note: "of the comparison", colorBy: "Movement Color" },
        { f: mea("Walk FX USD"), label: "of which FX translation", note: "part of the change" },
      ]),
      {
        type: "waterfallChart", id: "walk", box: { x: X0, y: TOP, w: 760, h: 236 }, title: mea("Title Walk"),
        roles: { Category: [col("walk_step", "step", "Step")], Y: [mea("Walk Value USD", "Change")] },
        sort: [{ field: col("walk_step", "step"), direction: "Ascending" }],
        objects: {
          ...costWaterfall,
          categoryAxis: [{ properties: { fontSize: lit(8) } }],
          valueAxis: [{ properties: { end: { expr: fieldExpr(mea("Walk Axis End USD")) } } }],
        },
      },
      {
        type: "clusteredBarChart", id: "by_portfolio", box: { x: X0 + 772, y: TOP, w: 292, h: H }, title: "Change by portfolio",
        roles: { Category: [col("dim_portfolio", "name", "Portfolio")], Y: [mea("Movement vs Compare USD", "Change")] },
        sort: [{ field: mea("Movement vs Compare USD"), direction: "Descending" }],
        objects: { ...barColorBy("Movement Color"), ...labelledBars(55) },
      },
      {
        type: "lineChart", id: "evolution", box: { x: X0, y: TOP + 248, w: 352, h: H - 248 }, title: mea("Title Evolution"), container: { title: { titleWrap: lit(true) } },
        roles: { Category: [col("dim_forecast_version", "cycle_label", "Cycle")], Y: [mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget")] },
        sort: [{ field: col("dim_forecast_version", "cycle_label"), direction: "Ascending" }],
        noFilterFrom: ["slicer_cycle"],
        objects: { ...seriesStyle([[mea("Outlook Gross USD"), BLUE], [mea("Budget USD"), GRAY, "dashed"]]), ...labelsExcept(mea("Budget USD")) },
      },
      {
        type: "tableEx", id: "cycles", box: { x: X0 + 364, y: TOP + 248, w: 396, h: H - 248 }, title: "Locked cycles",
        roles: {
          Values: [
            col("dim_forecast_version", "version", "Cycle"), col("dim_forecast_version", "status", "Status"),
            mea("Outlook Gross USD", "Outlook"), mea("Outlook vs Budget USD", "vs budget"), mea("Change vs Previous Cycle USD", "vs previous"),
          ],
        },
        sort: [{ field: col("dim_forecast_version", "version"), direction: "Descending" }],
        noFilterFrom: ["slicer_cycle", "slicer_compare"],
        widths: { "dim_forecast_version.version": 82, "dim_forecast_version.status": 56, "_Measures.Outlook Gross USD": 72, "_Measures.Outlook vs Budget USD": 76, "_Measures.Change vs Previous Cycle USD": 80 },
        objects: {
          values: [fontColorBy(mea("Outlook vs Budget USD"), "Gap Color")],
          total: [{ properties: { totals: lit(false) } }],
        },
      },
    ],
  },
  {
    id: "p04_scenarios",
    name: "Scenarios",
    title: "Which levers close the gap? Scenarios, FY2027",
    subtitle: "Each scenario = version of record plus named drivers. + = profit up.",
    scope: "FY2027 on the version of record FC-2026-11 (scenarios are run on it only). Pick a scenario at the top right; the table compares all four.",
    // Both filters are locked: the cards read DimDate, the bridge reads its own year, and they must not part.
    filters: [{ table: "DimDate", column: "Year", values: [2027], locked: true }, { table: "fact_scenario_bridge", column: "year", values: [2027], locked: true }],
    visuals: [
      cycleSlicer({ x: 908, y: 4, w: 148, h: 56 }, { recordOnly: true }),
      dropdown({ x: 1064, y: 4, w: 200, h: 56 }, col("dim_scenario", "name", "Scenario"), { id: "slicer_scenario", initial: "Downside" }),
      ...kpiRow([
        { f: mea("Scenario IT Cost in EBITDA USD"), label: "IT cost in EBITDA", note: "selected scenario", role: "primary" },
        { f: mea("Scenario vs Base USD"), label: "Gross IT cost vs Base", note: "+ = cost up", role: "budget", colorBy: "Scenario Color" },
        { f: mea("Scenario EBITDA Effect Total USD"), label: "EBITDA effect vs Base", note: "+ = profit up" },
        { f: mea("Scenario EBIT Effect Total USD"), label: "EBIT effect vs Base", note: "+ = profit up" },
        { f: mea("Scenario Gross vs Budget USD"), label: "Gross IT cost vs budget", note: "+ = above budget", role: "budget" },
      ]),
      {
        type: "waterfallChart", id: "bridge", box: { x: X0, y: TOP, w: 526, h: 224 }, title: "EBITDA bridge from the Base, by driver (+ = profit up)",
        roles: { Category: [col("fact_scenario_bridge", "step_label", "Driver")], Y: [mea("Scenario EBITDA Effect USD", "EBITDA effect")] },
        sort: [{ field: col("fact_scenario_bridge", "step_label"), direction: "Ascending" }],
        objects: { sentimentColors: [{ properties: { increaseFill: color(GREEN), decreaseFill: color(RED), totalFill: color(NAVY) } }], ...dataLabels, ...noLegend },
      },
      {
        type: "lineChart", id: "by_month", box: { x: X0 + 538, y: TOP, w: 526, h: 224 }, title: "IT cost in EBITDA by month: scenario against the Base",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Base IT Cost in EBITDA USD", "Base"), mea("Scenario IT Cost in EBITDA USD", "Scenario")] },
        objects: seriesStyle([[mea("Base IT Cost in EBITDA USD"), GRAY, "dashed"], [mea("Scenario IT Cost in EBITDA USD"), BLUE]]),
      },
      {
        type: "tableEx", id: "all_scenarios", box: { x: X0, y: TOP + 236, w: CW, h: H - 236 }, title: "All scenarios side by side",
        roles: {
          Values: [
            col("dim_scenario", "name", "Scenario"), mea("Scenario IT Cost in EBITDA USD", "IT cost in EBITDA"), mea("Scenario vs Base USD", "Gross vs Base"),
            mea("Scenario EBITDA Effect Total USD", "EBITDA effect"), mea("Scenario EBIT Effect Total USD", "EBIT effect"), mea("Scenario Gross vs Budget USD", "Gross vs budget"),
            col("dim_scenario", "drivers", "Drivers"),
          ],
        },
        sort: [{ field: col("dim_scenario", "name"), direction: "Ascending" }],
        noFilterFrom: ["slicer_scenario"],
        widths: {
          "dim_scenario.name": 90, "_Measures.Scenario IT Cost in EBITDA USD": 92, "_Measures.Scenario vs Base USD": 84, "_Measures.Scenario EBITDA Effect Total USD": 80,
          "_Measures.Scenario EBIT Effect Total USD": 76, "_Measures.Scenario Gross vs Budget USD": 92, "dim_scenario.drivers": 518,
        },
        objects: { values: [fontColorBy(mea("Scenario vs Base USD"), "Scenario Color"), { properties: { wordWrap: lit(true) } }], total: [{ properties: { totals: lit(false) } }] },
      },
    ],
  },
  {
    id: "p05_risks",
    name: "Risks and opportunities",
    title: "What is not in the forecast yet? FY2027",
    subtitle: "Open risks and opportunities, and IT cost in EBITDA as a range around the version of record.",
    scope: "FY2027, version of record FC-2026-11 (the register is kept on it). Expected = amount x probability. Best case = all opportunities, no risks.",
    filters: [{ table: "DimDate", column: "Year", values: [2027], locked: true }],
    visuals: [
      cycleSlicer(slicerBox(0, 1), { recordOnly: true }),
      ...kpiRow([
        { f: mea("Base IT Cost in EBITDA USD"), label: "Version of record", note: "IT cost in EBITDA", role: "primary" },
        { f: mea("Outlook Expected USD"), label: "Expected (weighted)", note: "with expected R&O" },
        { f: mea("Outlook Best Case USD"), label: "Best case", note: "opportunities, no risks" },
        { f: mea("Outlook Worst Case USD"), label: "Worst case", note: "risks, no opportunities" },
        { f: mea("Net Expected R&O USD"), label: "Net expected effect", note: "risks less opportunities" },
      ]),
      {
        type: "clusteredBarChart", id: "by_item", box: { x: X0, y: TOP, w: 420, h: H }, title: "Expected cost effect by item (risk +, opportunity -)",
        roles: { Category: [col("log_risks_opportunities", "title", "Item")], Y: [mea("Net Expected R&O USD", "Expected effect")] },
        sort: [{ field: mea("Net Expected R&O USD"), direction: "Descending" }],
        objects: { ...barColorBy("R&O Color"), ...labelledBars(60), categoryAxis: [{ properties: { maxMarginFactor: lit(60), innerPadding: lit(35), fontSize: lit(8) } }] },
      },
      {
        type: "tableEx", id: "register", box: { x: X0 + 432, y: TOP, w: 632, h: H }, title: "The register",
        roles: { Values: [col("log_risks_opportunities", "item_id", "ID"), col("log_risks_opportunities", "type", "Type"), col("log_risks_opportunities", "title", "Item"), col("log_risks_opportunities", "owner", "Owner"), mea("R&O Amount USD", "If it happens"), col("log_risks_opportunities", "probability", "Prob."), mea("Net Expected R&O USD", "Expected")] },
        widths: {
          "log_risks_opportunities.item_id": 50, "log_risks_opportunities.type": 84, "log_risks_opportunities.title": 160, "log_risks_opportunities.owner": 120,
          "_Measures.R&O Amount USD": 70, "log_risks_opportunities.probability": 50, "_Measures.Net Expected R&O USD": 70,
        },
        objects: { values: [fontColorBy(mea("Net Expected R&O USD"), "R&O Color"), { properties: { wordWrap: lit(true) } }] },
      },
    ],
  },
  {
    id: "p06_portfolio",
    name: "Portfolio view",
    title: "Portfolio view: run, change and products",
    subtitle: "The outlook by shared investment (RTB, CTB, products), against budget.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Run the business (RTB)", note: "outlook, gross", role: "primary", filters: [{ table: "dim_portfolio", column: "type", values: ["RTB"] }] },
        { f: mea("Outlook Gross USD"), label: "Change the business (CTB)", note: "outlook, gross", role: "primary", filters: [{ table: "dim_portfolio", column: "type", values: ["CTB"] }] },
        { f: mea("Outlook Gross USD"), label: "Products", note: "outlook, gross", role: "primary", filters: [{ table: "dim_portfolio", column: "type", values: ["Product"] }] },
        { f: mea("Change Share %"), label: "CTB share of the outlook", note: "of the outlook" },
        { f: mea("Outlook vs Budget USD"), label: "All portfolios vs budget", note: "+ = above budget", role: "budget", colorBy: "Gap Color" },
      ]),
      {
        type: "clusteredBarChart", id: "gap_by_portfolio", box: { x: X0, y: TOP, w: 400, h: H }, title: mea("Title Gap By Portfolio"),
        roles: { Category: [col("dim_portfolio", "name", "Portfolio")], Y: [mea("Outlook vs Budget USD", "Outlook vs budget")] },
        sort: [{ field: mea("Outlook vs Budget USD"), direction: "Descending" }],
        objects: { ...barColorBy("Gap Color"), ...labelledBars(45) },
      },
      {
        type: "hundredPercentStackedBarChart", id: "mix", box: { x: X0 + 412, y: TOP, w: 652, h: 156 }, title: "Run, change and product mix (excluding unallocated)",
        roles: { Category: [col("mix_basis", "basis", "Basis")], Series: [col("dim_portfolio", "type", "Portfolio type")], Y: [mea("Mix Value USD", "Cost")] },
        sort: [{ field: col("mix_basis", "basis"), direction: "Ascending" }],
        filters: [{ table: "dim_portfolio", column: "type", values: ["Unallocated"], exclude: true }],
        noFilterFrom: ["slicer_year"],
        objects: {
          dataPoint: [["RTB", NAVY], ["CTB", BLUE], ["Product", TEAL], ["Unallocated", "#AEB8C7"]].map(([v, hex]) => seriesValueColor(col("dim_portfolio", "type"), v!, hex!)),
          labels: [{ properties: { show: lit(true), color: color("#FFFFFF"), fontSize: lit(8), labelPrecision: lit(1) } }],
          valueAxis: [{ properties: { show: lit(false), gridlineShow: lit(false) } }],
          categoryAxis: [{ properties: { innerPadding: lit(10) } }],
          // Legend at the left, 8 pt (Kacper's layout in Desktop, 2026-12-14).
          legend: [{ properties: { position: lit("LeftCenter"), fontSize: lit(8) } }],
        },
      },
      {
        type: "tableEx", id: "portfolios", box: { x: X0 + 412, y: TOP + 168, w: 652, h: H - 168 }, title: "Portfolios: outlook, budget and change",
        roles: {
          Values: [
            col("dim_portfolio", "name", "Portfolio"), col("dim_portfolio", "type", "Type"), col("dim_portfolio", "owner", "Owner"),
            mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget"), mea("Outlook vs Budget USD", "vs budget"), mea("Movement vs Compare USD", "Change"),
          ],
        },
        sort: [{ field: mea("Outlook Gross USD"), direction: "Descending" }],
        widths: {
          "dim_portfolio.name": 150, "dim_portfolio.type": 56, "dim_portfolio.owner": 150, "_Measures.Outlook Gross USD": 62, "_Measures.Budget USD": 62,
          "_Measures.Outlook vs Budget USD": 72, "_Measures.Movement vs Compare USD": 70,
        },
        objects: {
          values: [fontColorBy(mea("Outlook vs Budget USD"), "Gap Color"), fontColorBy(mea("Movement vs Compare USD"), "Movement Color"), { properties: { wordWrap: lit(false) } }],
          grid: [{ properties: { rowPadding: lit(1) } }],
        },
      },
    ],
  },
  {
    id: "p07_actuals",
    name: "Actuals vs budget",
    title: "Actuals vs budget, 2026 year to date",
    subtitle: "Reconciled actuals against the budget for the same months. + = overspend.",
    scopeMeasure: "Scope Actuals",
    filters: [{ table: "DimDate", column: "Year", values: [2026] }],
    visuals: [
      cycleSlicer(slicerBox(0, 3)),
      dropdown(slicerBox(1, 3), col("dim_entity", "region", "Region"), { id: "slicer_region", multi: true }),
      dropdown(slicerBox(2, 3), col("dim_portfolio", "type", "Portfolio type"), { id: "slicer_type", multi: true }),
      ...kpiRow([
        { f: mea("Actuals YTD USD"), label: "Actuals YTD", note: "reconciled to the GL", role: "primary" },
        { f: mea("Budget YTD USD"), label: "Budget YTD", note: "same months", role: "budget" },
        { f: mea("Variance YTD USD"), label: "Variance YTD", note: "+ = overspend", role: "budget", colorBy: "Variance YTD Color" },
        { f: mea("Variance YTD %"), label: "Variance YTD %", note: "of budget YTD", role: "budget", colorBy: "Variance YTD Color" },
      ]),
      {
        type: "lineChart", id: "by_month", box: { x: X0, y: TOP, w: 526, h: 236 }, title: "Actuals and budget by month",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Cycle Actuals USD", "Actuals"), mea("Budget to Date USD", "Budget")] },
        sort: [{ field: col("DimDate", "Month Start"), direction: "Ascending" }],
        objects: seriesStyle([[mea("Cycle Actuals USD"), BLUE], [mea("Budget to Date USD"), GRAY, "dashed"]]),
      },
      {
        type: "clusteredColumnChart", id: "variance_by_month", box: { x: X0, y: TOP + 248, w: 526, h: 236 }, title: "Variance by month (+ = overspend)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Variance USD", "Variance")] },
        objects: { ...barColorBy("Variance Color"), ...dataLabels, ...noLegend, valueAxis: [{ properties: { show: lit(false), gridlineShow: lit(false) } }], categoryAxis: [{ properties: { innerPadding: lit(30) } }] },
      },
      {
        type: "pivotTable", id: "by_function", box: { x: X0 + 538, y: TOP, w: 526, h: 232 }, title: "By IT function (expand for P&L group)",
        roles: { Rows: [col("dim_cost_center", "it_function", "IT function"), col("dim_account", "pl_group", "P&L group")], Values: [mea("Cycle Actuals USD", "Actuals"), mea("Budget to Date USD", "Budget"), mea("Variance USD", "Variance"), mea("Variance %", "Variance %")] },
        objects: { values: [fontColorBy(mea("Variance USD"), "Variance Color"), fontColorBy(mea("Variance %"), "Variance Color")], grid: [{ properties: { rowPadding: lit(2) } }] },
      },
      {
        type: "clusteredBarChart", id: "variance_by_account", box: { x: X0 + 538, y: TOP + 244, w: 526, h: H - 244 }, title: "Where the variance comes from: by account, year to date",
        roles: { Category: [col("dim_account", "name", "Account")], Y: [mea("Variance USD", "Variance")] },
        sort: [{ field: mea("Variance USD"), direction: "Descending" }],
        objects: { ...barColorBy("Variance Color"), ...labelledBars(40) },
      },
    ],
  },
  {
    id: "p08_igcs",
    name: "IGCS capitalization",
    title: "Capitalized software (IGCS, IAS 38): actual and forecast",
    subtitle: "Development cost capitalized from time tracking, its EBITDA effect and the amortization after.",
    scopeMeasure: "Scope IGCS",
    visuals: [
      cycleSlicer(slicerBox(0, 2)),
      dropdown(slicerBox(1, 2), col("DimDate", "Year", "Year"), { id: "slicer_igcs_year", initial: 2027, filters: [{ table: "DimDate", column: "Year", values: [2025, 2026, 2027, 2028, 2029] }] }),
      ...kpiRow([
        { f: mea("EBITDA Effect of IGCS Outlook USD"), label: "Capitalized (EBITDA up)", note: "full year, actual + forecast", role: "primary" },
        { f: mea("Planned Capitalization USD"), label: "of which forecast", note: "plan of the selected cycle", role: "neutral" },
        { f: mea("IGCS Amortization Outlook Total USD"), label: "Amortization + impairment", note: "IAS 38 / IAS 36, actual + fcst" },
        { f: mea("EBIT Effect of IGCS Outlook USD"), label: "Net effect on EBIT", note: "+ = profit up, - = cost" },
        { f: mea("IGCS Net Book Value USD"), label: "Net book value, year end", note: "IGCS, version of record" },
      ]),
      {
        type: "columnChart", id: "by_month", box: { x: X0, y: TOP, w: 652, h: 234 }, title: "Capitalized by month: actual and forecast",
        // Month ("Jan".."Dec", one year from the slicer): one bar per month on a category axis; the colour tells actual
        // from forecast, which moves with the selected cycle's close.
        roles: { Category: [col("DimDate", "Month", "Month")], Y: [mea("Capitalized USD", "Actual"), mea("Planned Capitalization USD", "Forecast")] },
        sort: [{ field: col("DimDate", "Month"), direction: "Ascending" }],
        objects: { ...seriesStyle([[mea("Capitalized USD"), BLUE], [mea("Planned Capitalization USD"), LIGHT_BLUE]]), categoryAxis: [{ properties: { innerPadding: lit(25) } }], legend: [{ properties: { show: lit(true), position: lit("TopRight") } }] },
      },
      {
        type: "columnChart", id: "amortization_by_month", box: { x: X0, y: TOP + 246, w: 652, h: H - 246 }, title: "Amortization and impairment by month: actual and forecast",
        roles: { Category: [col("DimDate", "Month", "Month")], Y: [mea("IGCS Amortization Actual USD", "Actual"), mea("Amortization Outlook USD", "Forecast")] },
        sort: [{ field: col("DimDate", "Month"), direction: "Ascending" }],
        objects: { ...seriesStyle([[mea("IGCS Amortization Actual USD"), TEAL], [mea("Amortization Outlook USD"), "#5FB3A9"]]), categoryAxis: [{ properties: { innerPadding: lit(25) } }], legend: [{ properties: { show: lit(true), position: lit("TopRight") } }] },
      },
      {
        type: "tableEx", id: "by_year", box: { x: X0 + 664, y: TOP, w: 400, h: 196 }, title: "By year, actual + forecast ($M)",
        roles: { Values: [col("DimDate", "Year", "Year"), mea("EBITDA Effect of IGCS Outlook USD", "Capitalized"), mea("IGCS Amortization Outlook Total USD", "Amortization"), mea("EBIT Effect of IGCS Outlook USD", "EBIT effect"), mea("IGCS Net Book Value USD", "Book value")] },
        filters: [{ table: "DimDate", column: "Year", values: [2025, 2026, 2027, 2028, 2029] }],
        sort: [{ field: col("DimDate", "Year"), direction: "Ascending" }],
        noFilterFrom: ["slicer_igcs_year"],
        // No totals row: it would add flows (capitalized, amortization) to a balance (book value).
        objects: { total: [{ properties: { totals: lit(false) } }] },
        widths: { "DimDate.Year": 40, "_Measures.EBITDA Effect of IGCS Outlook USD": 72, "_Measures.IGCS Amortization Outlook Total USD": 92, "_Measures.EBIT Effect of IGCS Outlook USD": 72, "_Measures.IGCS Net Book Value USD": 72 },
      },
      {
        type: "tableEx", id: "assets", box: { x: X0 + 664, y: TOP + 208, w: 400, h: H - 208 }, title: "IGCS assets (book value at year end, $M)",
        roles: { Values: [col("dim_asset", "project_id", "Project"), col("dim_asset", "available_for_use", "Go-live"), col("dim_asset", "useful_life_months", "Life"), col("dim_asset", "status", "Status (Nov 2026)"), mea("IGCS Net Book Value USD", "Book value")] },
        filters: [{ table: "dim_asset", column: "asset_type", values: ["IGCS"] }],
        // Seven projects (four built, three in the pipeline) without a scrollbar.
        objects: { grid: [{ properties: { rowPadding: lit(2) } }] },
        widths: { "dim_asset.project_id": 72, "dim_asset.available_for_use": 56, "dim_asset.useful_life_months": 36, "dim_asset.status": 120, "_Measures.IGCS Net Book Value USD": 66 },
      },
    ],
  },
  {
    id: "p09_showback",
    name: "Showback",
    title: "Who consumes IT? Showback, 2026",
    subtitle: "IT cost charged back to business units by each portfolio's key (users, headcount, tickets, revenue).",
    scopeMeasure: "Scope Showback",
    filters: [{ table: "DimDate", column: "Year", values: [2026] }],
    visuals: [
      cycleSlicer(slicerBox(0, 1)),
      ...kpiRow([
        { f: mea("Showback USD"), label: "IT cost shown back", note: "2026, all business units", role: "primary" },
        { f: mea("Employees (avg)"), label: "Employees", note: "average headcount" },
        { f: mea("IT Cost per Employee (annualized)"), label: "IT cost per employee", note: "annualized" },
      ]),
      {
        type: "clusteredBarChart", id: "by_unit", box: { x: X0, y: TOP, w: 452, h: H }, title: "IT cost by business unit",
        roles: { Category: [col("dim_business_unit", "name", "Business unit")], Y: [mea("Showback USD", "IT cost")] },
        sort: [{ field: mea("Showback USD"), direction: "Descending" }],
        objects: { ...seriesStyle([[mea("Showback USD"), BLUE]]), ...labelledBars(40) },
      },
      {
        type: "pivotTable", id: "by_type", box: { x: X0 + 464, y: TOP, w: 600, h: 340 }, title: "By business unit and portfolio type (run, change, product)",
        roles: { Rows: [col("dim_business_unit", "name", "Business unit")], Columns: [col("dim_portfolio", "type", "Portfolio type")], Values: [mea("Showback USD", "IT cost")] },
        objects: { grid: [{ properties: { rowPadding: lit(6) } }] },
      },
    ],
  },
  {
    id: "p10_accuracy",
    name: "Forecast accuracy",
    title: "How far can we trust the forecast?",
    subtitle: "Backtest at 12 past cutoffs, methods compared, locked cycles against actuals.",
    scope: "This page tests one past cycle against the actuals booked since, so it has its own cycle pick (top right; constant currency).",
    visuals: [
      dropdown(slicerBox(0, 1), col("dim_forecast_version", "version", "Cycle to test"), { id: "slicer_version", initial: "FC-2026-06" }),
      ...kpiRow([
        { f: mea("Backtest WAPE"), label: "Backtest error (WAPE)", note: "12 cutoffs, all accounts", role: "primary" },
        { f: mea("Version WAPE"), label: "Selected cycle: error", note: "WAPE against actuals", role: "compare" },
        { f: mea("Version Error %"), label: "Selected cycle: bias", note: "+ = forecast too high", role: "compare" },
      ]),
      {
        // Columns side by side, month order (Kacper's change in Desktop, 2026-12-14).
        type: "lineClusteredColumnComboChart", id: "version_vs_actual", box: { x: X0, y: TOP, w: 526, h: H }, title: "Selected cycle against actuals (constant currency)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Version Actual USD", "Actual"), mea("Version Forecast Gross USD", "Forecast at lock")] },
        sort: [{ field: col("DimDate", "Month Start"), direction: "Ascending" }],
        objects: seriesStyle([[mea("Version Actual USD"), BLUE], [mea("Version Forecast Gross USD"), ORANGE]]),
      },
      {
        type: "pivotTable", id: "methods", box: { x: X0 + 538, y: TOP, w: 526, h: H }, title: "Statistical methods compared: WAPE (shaded = method in use)",
        roles: { Rows: [col("dim_account", "name", "Account")], Columns: [col("fact_forecast_accuracy", "method", "Method")], Values: [mea("Method Backtest WAPE", "WAPE")] },
        filters: [{ table: "fact_forecast_accuracy", column: "basis", values: ["comparison"] }],
        objects: {
          values: [{ properties: { backColor: colorBy("Chosen Method Color") }, selector: { ...everyPoint, metadata: "_Measures.Method Backtest WAPE" } }],
          subTotals: [{ properties: { rowSubtotals: lit(false), columnSubtotals: lit(false) } }],
          grid: [{ properties: { rowPadding: lit(8) } }],
        },
      },
    ],
  },
  {
    id: "p11_reconciliation",
    name: "Reconciliation",
    title: "Can we trust these numbers?",
    subtitle: "The portfolio GL reconciled to the source GL every month by entity, unallocated cost and open keys.",
    scopeMeasure: "Scope Reconciliation",
    visuals: [
      cycleSlicer(slicerBox(0, 1)),
      ...kpiRow([
        { f: mea("Reconciliation Status"), label: "Control check", note: "months to the close", role: "primary", size: 14 },
        { f: mea("Unallocated USD"), label: "Unallocated cost", note: "not on a portfolio" },
        { f: mea("Unallocated %"), label: "Unallocated %", note: "of IT cost" },
        { f: mea("Keys Pending Review"), label: "Keys pending review", note: "allocation keys, status today" },
      ]),
      {
        type: "pivotTable", id: "control_totals", exact: true, box: { x: X0, y: TOP, w: 440, h: 300 }, title: "Control totals by entity: source GL against allocated actuals",
        roles: { Rows: [col("dim_entity", "name", "Entity")], Values: [mea("Source GL USD", "Source GL"), mea("Cycle Actuals USD", "Allocated actuals"), mea("Control Difference USD", "Difference")] },
      },
      {
        type: "tableEx", id: "exceptions", exact: true, box: { x: X0 + 452, y: TOP, w: 612, h: H }, title: "Reconciliation exceptions by month",
        roles: { Values: [col("fact_recon_exceptions", "entity", "Entity"), col("fact_recon_exceptions", "period", "Year-Month"), col("fact_recon_exceptions", "issue", "Issue"), col("fact_recon_exceptions", "status", "Status"), col("fact_recon_exceptions", "variance_usd", "Variance USD"), col("fact_recon_exceptions", "note", "Note")] },
        // One row per exception, for the months to the selected cycle's close.
        filters: [{ table: "_Measures", column: "Exception In Cycle", values: [1], measure: true }],
        sort: [{ field: col("fact_recon_exceptions", "period"), direction: "Ascending" }],
        widths: {
          "fact_recon_exceptions.entity": 48, "fact_recon_exceptions.period": 58, "fact_recon_exceptions.issue": 104, "fact_recon_exceptions.status": 92,
          "fact_recon_exceptions.variance_usd": 90, "fact_recon_exceptions.note": 192,
        },
        // Variances to the cent; no totals row (exceptions of different kinds do not add up).
        objects: { values: [{ properties: { wordWrap: lit(false) } }], total: [{ properties: { totals: lit(false) } }] },
      },
    ],
  },
  // ---- Division detail: for the finance managers of each division (business unit), below the executive pages ----
  {
    id: "p12_month",
    name: "Month and YTD",
    title: "Month and year to date, by division",
    subtitle: "A closed month against budget, year to date and the full-year outlook, for any division.",
    scopeMeasure: "Scope Month",
    visuals: [
      ...detailSlicers(["cycle", "month", "division", "type"], 132),
      ...kpiRow([
        { f: mea("Month Actual USD"), label: "Month actual", note: "selected month", role: "primary" },
        { f: mea("Month vs Budget USD"), label: "Month vs budget", note: "+ = overspend", role: "budget", colorBy: "Month Color" },
        { f: mea("YTD Actual USD"), label: "Year to date actual", note: "Jan to selected month", role: "primary" },
        { f: mea("YTD vs Budget USD"), label: "YTD vs budget", note: "+ = overspend", role: "budget", colorBy: "YTD Color" },
        { f: mea("YTD vs Budget %"), label: "YTD vs budget %", note: "of budget to date", role: "budget", colorBy: "YTD Color" },
        { f: mea("FY Outlook vs Budget USD"), label: "Full year vs budget", note: "actual + forecast", role: "budget", colorBy: "FY Color" },
      ]),
      {
        type: "lineChart", id: "trend", box: { x: X0, y: TOP, w: CW, h: 176 }, title: mea("Title Month Trend"),
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Trend Actual USD", "Actual"), mea("Trend Forecast USD", "Forecast"), mea("Trend Budget USD", "Budget")] },
        objects: {
          ...seriesStyle([[mea("Trend Actual USD"), BLUE], [mea("Trend Forecast USD"), LIGHT_BLUE, "dashed"], [mea("Trend Budget USD"), GRAY, "dashed"]]),
          legend: [{ properties: { show: lit(true), position: lit("TopRight") } }],
        },
      },
      {
        type: "pivotTable", id: "by_investment", box: { x: X0, y: TOP + 188, w: CW, h: H - 188 }, title: mea("Title Month Matrix"), thousands: true,
        roles: {
          Rows: [col("dim_portfolio", "type", "Investment type"), col("dim_portfolio", "name", "Portfolio"), col("dim_account", "name", "Account")],
          Values: [
            mea("Month Actual USD", "Month actual"), mea("Month vs Budget USD", "Month vs budget"), mea("YTD Actual USD", "YTD actual"), mea("YTD Budget USD", "YTD budget"),
            mea("YTD vs Budget USD", "YTD vs budget"), mea("YTD vs Budget %", "YTD vs budget %"), mea("FY Outlook USD", "FY outlook"), mea("FY Budget USD", "FY budget"),
            mea("FY Outlook vs Budget USD", "FY vs budget"),
          ],
        },
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        objects: {
          values: [fontColorBy(mea("Month vs Budget USD"), "Month Color"), fontColorBy(mea("YTD vs Budget USD"), "YTD Color"), fontColorBy(mea("YTD vs Budget %"), "YTD Color"), fontColorBy(mea("FY Outlook vs Budget USD"), "FY Color")],
          grid: [{ properties: { rowPadding: lit(2) } }],
        },
      },
    ],
  },
  {
    id: "p13_divisions",
    name: "Division overview",
    title: "Division overview: who carries the IT cost",
    subtitle: "Each division's IT cost against budget: year to date and the full-year outlook.",
    scopeMeasure: "Scope Divisions",
    visuals: [
      ...detailSlicers(["cycle", "month", "type"]),
      ...kpiRow([
        { f: mea("YTD Actual USD"), label: "Year to date actual", note: "all divisions", role: "primary" },
        { f: mea("YTD vs Budget USD"), label: "YTD vs budget", note: "+ = overspend", role: "budget", colorBy: "YTD Color" },
        { f: mea("FY Outlook USD"), label: "Full-year outlook", note: "actual + forecast", role: "primary" },
        { f: mea("FY Outlook vs Budget USD"), label: "Full year vs budget", note: "+ = overspend", role: "budget", colorBy: "FY Color" },
      ]),
      {
        type: "tableEx", id: "divisions", box: { x: X0, y: TOP, w: CW, h: 262 }, title: mea("Title Division Table"),
        roles: {
          Values: [
            col("dim_business_unit", "name", "Division"), mea("YTD Actual USD", "YTD actual"), mea("YTD Budget USD", "YTD budget"), mea("YTD vs Budget USD", "YTD vs budget"),
            mea("YTD vs Budget %", "YTD %"), mea("FY Outlook USD", "FY outlook"), mea("FY Budget USD", "FY budget"), mea("FY Outlook vs Budget USD", "FY vs budget"),
            mea("FY Outlook vs Budget %", "FY %"),
          ],
        },
        sort: [{ field: mea("FY Outlook USD"), direction: "Descending" }],
        widths: {
          "dim_business_unit.name": 200, "_Measures.YTD Actual USD": 100, "_Measures.YTD Budget USD": 100, "_Measures.YTD vs Budget USD": 100, "_Measures.YTD vs Budget %": 100,
          "_Measures.FY Outlook USD": 100, "_Measures.FY Budget USD": 100, "_Measures.FY Outlook vs Budget USD": 100, "_Measures.FY Outlook vs Budget %": 100,
        },
        objects: {
          values: [fontColorBy(mea("YTD vs Budget USD"), "YTD Color"), fontColorBy(mea("YTD vs Budget %"), "YTD Color"), fontColorBy(mea("FY Outlook vs Budget USD"), "FY Color"), fontColorBy(mea("FY Outlook vs Budget %"), "FY Color")],
          grid: [{ properties: { rowPadding: lit(2) } }],
        },
      },
      {
        type: "barChart", id: "mix", box: { x: X0, y: TOP + 274, w: 520, h: H - 274 }, title: mea("Title Division Mix"),
        roles: { Category: [col("dim_business_unit", "name", "Division")], Series: [col("dim_portfolio", "type", "Investment type")], Y: [mea("FY Outlook USD", "Full-year outlook")] },
        sort: [{ field: mea("FY Outlook USD"), direction: "Descending" }],
        objects: {
          dataPoint: [["RTB", NAVY], ["CTB", BLUE], ["Product", TEAL]].map(([v, hex]) => seriesValueColor(col("dim_portfolio", "type"), v!, hex!)),
          valueAxis: [{ properties: { show: lit(false), gridlineShow: lit(false) } }],
          // Seven divisions without a scrollbar: thin gaps between the bars, legend on the right.
          categoryAxis: [{ properties: { innerPadding: lit(12) } }],
          legend: [{ properties: { show: lit(true), position: lit("Right") } }],
        },
      },
      {
        type: "clusteredBarChart", id: "gap", box: { x: X0 + 532, y: TOP + 274, w: 532, h: H - 274 }, title: mea("Title Division Gap"),
        roles: { Category: [col("dim_business_unit", "name", "Division")], Y: [mea("YTD vs Budget USD", "YTD vs budget")] },
        sort: [{ field: mea("YTD vs Budget USD"), direction: "Descending" }],
        objects: { ...barColorBy("YTD Color"), ...labelledBars(40) },
      },
    ],
  },
  {
    id: "p14_monthly",
    name: "Monthly detail",
    title: "Monthly detail: actuals and forecast",
    subtitle: "Every month of the year, actual and forecast.",
    scopeMeasure: "Scope Monthly",
    visuals: [
      ...detailSlicers(["cycle", "year", "division", "type", "function"], 124),
      {
        type: "pivotTable", id: "by_investment", box: { x: X0, y: 96, w: CW, h: 286 }, title: "By investment type, portfolio and account ($K)", thousands: true,
        roles: {
          Rows: [col("dim_portfolio", "type", "Investment type"), col("dim_portfolio", "name", "Portfolio"), col("dim_account", "name", "Account")],
          Columns: [col("DimDate", "Month", "Month")],
          Values: [mea("Outlook Div USD", "Cost")],
        },
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        // Forecast months of the selected cycle on a light blue cell; the column headers are plain months.
        objects: {
          grid: [{ properties: { rowPadding: lit(2) } }],
          values: [{ properties: { fontSize: lit(8) } }, { properties: { backColor: colorBy("Forecast Month Shade") }, selector: { ...everyPoint, metadata: "_Measures.Outlook Div USD" } }],
        },
      },
      {
        type: "pivotTable", id: "by_function", box: { x: X0, y: 394, w: CW, h: BOTTOM - 394 }, title: "By IT function, cost center and account ($K)", thousands: true,
        roles: {
          Rows: [col("dim_cost_center", "it_function", "IT function"), col("dim_cost_center", "cost_center", "Cost center"), col("dim_account", "name", "Account")],
          Columns: [col("DimDate", "Month", "Month")],
          Values: [mea("Outlook Div USD", "Cost")],
        },
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        // Forecast months of the selected cycle on a light blue cell; the column headers are plain months.
        objects: {
          grid: [{ properties: { rowPadding: lit(2) } }],
          values: [{ properties: { fontSize: lit(8) } }, { properties: { backColor: colorBy("Forecast Month Shade") }, selector: { ...everyPoint, metadata: "_Measures.Outlook Div USD" } }],
        },
      },
    ],
  },
];

function visualName(pageId: string, v: VisualSpec, i: number) {
  return `${pageId}_${v.id ?? `v${String(i + 1).padStart(2, "0")}`}`;
}

function visualJson(name: string, z: number, v: VisualSpec) {
  // Power BI refuses a query with two fields of the same native name (dim_portfolio.name and dim_account.name):
  // number the second one.
  const seen = new Map<string, number>();
  const unique = (p: ReturnType<typeof projection>) => {
    const n = (seen.get(p.nativeQueryRef) ?? 0) + 1;
    seen.set(p.nativeQueryRef, n);
    return n === 1 ? p : { ...p, nativeQueryRef: `${p.nativeQueryRef}${n}` };
  };
  const queryState = v.roles
    ? Object.fromEntries(Object.entries(v.roles).map(([role, fields]) => [role, { projections: fields.map(projection).map(unique) }]))
    : undefined;
  const sortDefinition = v.sort
    ? { sort: v.sort.map((s) => ({ field: fieldExpr(s.field), direction: s.direction })), isDefaultSort: false }
    : undefined;
  const titleProps: Record<string, unknown> | undefined = v.title
    ? { show: lit(true), text: typeof v.title === "string" ? lit(v.title) : { expr: fieldExpr(v.title) }, ...(v.container?.title ?? {}) }
    : v.type === "slicer" || v.type === "pageNavigator" ? v.container?.title : { show: lit(false), ...(v.container?.title ?? {}) };
  // Alt text for screen readers: the visual's title (a card's label), static or from its title measure.
  const altText = v.title ? { general: { altText: typeof v.title === "string" ? lit(v.title) : { expr: fieldExpr(v.title) } } } : {};
  const container = Object.fromEntries(
    Object.entries({ ...(v.container ?? {}), ...altText, ...(titleProps ? { title: titleProps } : {}) }).map(([k, props]) => [k, [{ properties: props }]]),
  );
  // Tables and matrices: money columns in $M, one decimal, like the cards and charts.
  let objects = v.objects;
  if ((v.type === "tableEx" || v.type === "pivotTable") && !v.exact) {
    const money = Object.values(v.roles ?? {}).flat().filter(isMoney);
    const units = v.thousands ? THOUSANDS : MILLIONS;
    if (money.length) objects = { ...objects, columnFormatting: money.map((f) => ({ properties: units, selector: { metadata: queryRef(f) } })) };
  }
  if (v.widths) {
    objects = {
      ...objects,
      // Power BI shows a horizontal scrollbar unless the columns leave about 48 px (padding, vertical scrollbar):
      // scale the widths down to fit.
      columnWidth: Object.entries(v.widths).map(([ref, px]) => {
        const sum = Object.values(v.widths!).reduce((x, y) => x + y, 0);
        return { properties: { value: lit(Math.floor(px * Math.min(1, (v.box.w - 48) / sum))) }, selector: { metadata: ref } };
      }),
      // Without this Power BI sizes the columns to their content and ignores the widths (horizontal scrollbar).
      columnHeaders: [...((objects?.columnHeaders as unknown[]) ?? []), { properties: { autoSizeColumnWidth: lit(false) } }],
    };
  }
  return {
    $schema: `${SCHEMA}/item/report/definition/visualContainer/${V.visual}/schema.json`,
    name,
    position: { x: v.box.x, y: v.box.y, z, width: v.box.w, height: v.box.h, tabOrder: z },
    visual: {
      visualType: v.type,
      ...(queryState ? { query: { queryState, ...(sortDefinition ? { sortDefinition } : {}) } } : {}),
      ...(objects ? { objects } : {}),
      ...(Object.keys(container).length ? { visualContainerObjects: container } : {}),
      ...(v.sync ? { syncGroup: { groupName: v.sync, fieldChanges: true, filterChanges: true } } : {}),
      drillFilterOtherVisuals: true,
    },
    ...(v.filters ? { filterConfig: { filters: v.filters.map((f, k) => filterContainer(`${name}_f${k + 1}`, f)) } } : {}),
  };
}

/** Custom theme on top of the base theme: brand colours, a quiet type scale, visuals without boxes (the background
 * image draws the cards), light gridlines and one table style. */
const THEME = {
  name: "Example Inc",
  dataColors: [BLUE, ORANGE, TEAL, GRAY, LIGHT_BLUE, NAVY, "#B7791F", "#7C5CC4"],
  background: "#FFFFFF",
  foreground: INK,
  tableAccent: BLUE,
  good: GREEN,
  neutral: GRAY,
  bad: RED,
  maximum: NAVY,
  center: "#EEF1F5",
  minimum: RED,
  textClasses: {
    callout: { fontFace: "Segoe UI Semibold", fontSize: 20, color: INK },
    title: { fontFace: "Segoe UI Semibold", fontSize: 10, color: INK },
    header: { fontFace: "Segoe UI Semibold", fontSize: 9, color: MUTED },
    label: { fontFace: "Segoe UI", fontSize: 9, color: INK },
  },
  visualStyles: {
    "*": {
      "*": {
        title: [{ show: true, fontSize: 10, fontFamily: "Segoe UI Semibold", fontColor: { solid: { color: INK } }, alignment: "left", titleWrap: false }],
        subTitle: [{ show: false }],
        visualHeader: [{ show: false }],
        background: [{ show: false }],
        border: [{ show: false }],
        dropShadow: [{ show: false }],
        padding: [{ left: 14, top: 10, right: 14, bottom: 8 }],
        spacing: [{ customizeSpacing: true, spaceBelowTitle: 6, spaceAbovePlotArea: 6, spaceBelowSubTitle: 4, verticalSpacing: 2 }],
        categoryAxis: [{ fontSize: 8, labelColor: { solid: { color: MUTED } }, showAxisTitle: false, gridlineShow: false }],
        valueAxis: [{ fontSize: 8, labelColor: { solid: { color: MUTED } }, showAxisTitle: false, gridlineShow: true, gridlineColor: { solid: { color: "#E6EAF0" } }, gridlineThickness: 1, gridlineStyle: "solid" }],
        labels: [{ fontSize: 8, color: { solid: { color: LABEL } } }],
        legend: [{ show: true, position: "Top", fontSize: 8, labelColor: { solid: { color: MUTED } } }],
      },
    },
    lineChart: { "*": { lineStyles: [{ lineChartType: "linear", strokeWidth: 2 }] } },
    lineStackedColumnComboChart: { "*": { lineStyles: [{ lineChartType: "linear", strokeWidth: 2 }] } },
    tableEx: {
      "*": {
        actionButtonSection: [{ show: false }],
        columnHeaders: [{ fontSize: 9, fontFamily: "Segoe UI Semibold", fontColor: { solid: { color: MUTED } }, backColor: { solid: { color: "#F1F4F8" } }, wordWrap: true }],
        values: [{ fontSize: 9, fontColorPrimary: { solid: { color: INK } }, fontColorSecondary: { solid: { color: INK } }, backColorPrimary: { solid: { color: "#FFFFFF" } }, backColorSecondary: { solid: { color: "#FFFFFF" } } }],
        grid: [{ gridHorizontal: true, gridHorizontalColor: { solid: { color: "#EEF1F5" } }, gridHorizontalWeight: 1, gridVertical: false, rowPadding: 4, outlineColor: { solid: { color: "#D0D7E2" } } }],
        total: [{ fontFamily: "Segoe UI Semibold", fontColor: { solid: { color: INK } }, backColor: { solid: { color: "#F7F9FC" } } }],
      },
    },
    pivotTable: {
      "*": {
        actionButtonSection: [{ show: false }],
        columnHeaders: [{ fontSize: 9, fontFamily: "Segoe UI Semibold", fontColor: { solid: { color: MUTED } }, backColor: { solid: { color: "#F1F4F8" } }, wordWrap: true }],
        rowHeaders: [{ fontSize: 9, fontColor: { solid: { color: INK } } }],
        values: [{ fontSize: 9, fontColorPrimary: { solid: { color: INK } }, fontColorSecondary: { solid: { color: INK } }, backColorPrimary: { solid: { color: "#FFFFFF" } }, backColorSecondary: { solid: { color: "#FFFFFF" } } }],
        grid: [{ gridHorizontal: true, gridHorizontalColor: { solid: { color: "#EEF1F5" } }, gridHorizontalWeight: 1, gridVertical: false, rowPadding: 4, outlineColor: { solid: { color: "#D0D7E2" } } }],
        subTotals: [{ fontFamily: "Segoe UI Semibold" }],
        total: [{ fontFamily: "Segoe UI Semibold", fontColor: { solid: { color: INK } }, backColor: { solid: { color: "#F7F9FC" } } }],
      },
    },
    page: { "*": { background: [{ color: { solid: { color: CANVAS } }, transparency: 0 }], outspace: [{ color: { solid: { color: CANVAS } } }] } },
  },
};

/** Background images: the SVG sources are generated here; scripts/render-powerbi-backgrounds.ts renders them to PNG. */
export const BG_DIR = join(OUT, "backgrounds");
const bgName = (pageId: string) => `bg_${pageId}.png`;

/** The background as an image visual under everything else: unlike a page background image, it shares the visuals'
 * coordinates, so cards and icons line up with the text on screen and in the PDF export. */
function backgroundVisual(p: PageSpec): VisualSpec {
  return {
    type: "image",
    id: "background",
    box: { x: 0, y: 0, w: 1280, h: 720 },
    card: false,
    container: { padding: { top: lit(0), bottom: lit(0), left: lit(0), right: lit(0) }, general: { altText: lit("Page background") } },
    objects: {
      general: [{ properties: { imageUrl: { expr: { ResourcePackageItem: { PackageName: "RegisteredResources", PackageType: 1, ItemName: bgName(p.id) } } } } }],
      imageScaling: [{ properties: { imageScalingType: lit("Fit") } }],
    },
  };
}

export function backgrounds(): Record<string, string> {
  return Object.fromEntries(PAGES.map((p) => [p.id, backgroundSvg(p, [...chrome(p), ...p.visuals])]));
}

function buildReport() {
  const files: Record<string, string | Buffer> = {};
  files["definition.pbir"] = json({
    $schema: `${SCHEMA}/item/report/definitionProperties/2.0.0/schema.json`,
    version: "4.0",
    datasetReference: { byPath: { path: `../${NAME}.SemanticModel` } },
  });
  files[".platform"] = json({
    $schema: `${SCHEMA}/gitIntegration/platformProperties/2.0.0/schema.json`,
    metadata: { type: "Report", displayName: NAME },
    config: { version: "2.0", logicalId: "0b5c8e7a-2f3d-4e91-b6a4-7c2d9e1f3a52" },
  });
  files[`StaticResources/SharedResources/BaseThemes/${BASE_THEME}.json`] = readFileSync(join(OUT, "base-theme", `${BASE_THEME}.json`), "utf8");
  files["StaticResources/RegisteredResources/ExampleIncTheme.json"] = json(THEME);
  files["definition/version.json"] = json({ $schema: `${SCHEMA}/item/report/definition/versionMetadata/1.0.0/schema.json`, version: "2.0.0" });
  files["definition/report.json"] = json({
    $schema: `${SCHEMA}/item/report/definition/report/${V.report}/schema.json`,
    themeCollection: {
      baseTheme: { name: BASE_THEME, reportVersionAtImport: THEME_VERSION, type: "SharedResources" },
      customTheme: { name: "ExampleIncTheme.json", reportVersionAtImport: THEME_VERSION, type: "RegisteredResources" },
    },
    resourcePackages: [
      { name: "SharedResources", type: "SharedResources", items: [{ name: BASE_THEME, path: `BaseThemes/${BASE_THEME}.json`, type: "BaseTheme" }] },
      {
        name: "RegisteredResources",
        type: "RegisteredResources",
        items: [
          { name: "ExampleIncTheme.json", path: "ExampleIncTheme.json", type: "CustomTheme" },
          ...PAGES.map((p) => ({ name: bgName(p.id), path: bgName(p.id), type: "Image" })),
        ],
      },
    ],
  });
  files["definition/pages/pages.json"] = json({
    $schema: `${SCHEMA}/item/report/definition/pagesMetadata/1.0.0/schema.json`,
    pageOrder: PAGES.map((p) => p.id),
    activePageName: PAGES[0]!.id,
  });
  for (const p of PAGES) {
    const visuals = [backgroundVisual(p), ...chrome(p), ...p.visuals];
    const names = visuals.map((v, i) => visualName(p.id, v, i));
    const byId = new Map(visuals.map((v, i) => [v.id, names[i]!]));
    const interactions = visuals.flatMap((v, i) => (v.noFilterFrom ?? []).map((src) => ({ source: byId.get(src)!, target: names[i]!, type: "NoFilter" })));
    files[`definition/pages/${p.id}/page.json`] = json({
      $schema: `${SCHEMA}/item/report/definition/page/${V.page}/schema.json`,
      name: p.id,
      displayName: p.name,
      displayOption: "FitToPage",
      height: 720,
      width: 1280,
      objects: {
        background: [{ properties: { color: color(CANVAS), transparency: lit(0) } }],
        outspace: [{ properties: { color: color(CANVAS) } }],
      },
      ...(p.filters ? { filterConfig: { filters: p.filters.map((f, k) => filterContainer(`${p.id}_f${k + 1}`, f)) } } : {}),
      ...(interactions.length ? { visualInteractions: interactions } : {}),
    });
    visuals.forEach((v, i) => {
      files[`definition/pages/${p.id}/visuals/${names[i]}/visual.json`] = json(visualJson(names[i]!, i * 1000, v));
    });
    const png = join(BG_DIR, `${p.id}.png`);
    if (!existsSync(png)) throw new Error(`powerbi/backgrounds/${p.id}.png is missing: run npm run render:powerbi-backgrounds`);
    files[`StaticResources/RegisteredResources/${bgName(p.id)}`] = readFileSync(png);
  }
  return files;
}

// ---------------------------------------------------------------------------------------------
// Checks and output
// ---------------------------------------------------------------------------------------------

function json(x: unknown): string {
  return `${JSON.stringify(x, null, 2)}\n`;
}

/** Every column in queries.pq must exist in its CSV, and every field a visual uses must exist in the model. */
function check(tables: TableDef[], measures: MeasureDef[]) {
  const errors: string[] = [];
  for (const t of tables.filter((x) => x.file)) {
    const header = readFileSync(join(ROOT, "data", t.file), "utf8").split(/\r?\n/, 1)[0]!.split(",");
    for (const c of t.columns) if (!header.includes(c.name)) errors.push(`${t.name}: column ${c.name} is not in data/${t.file}`);
  }
  const columns = new Map<string, Set<string>>(tables.map((t) => [t.name, new Set([...t.columns, ...(t.extraColumns ?? [])].map((c) => c.name))]));
  // Columns the date table declares, so a visual cannot use one that Power Query adds but the model leaves out.
  columns.set("DimDate", new Set([...DIM_DATE.matchAll(/^\tcolumn '?([^'\n]+?)'?$/gm)].map((m) => m[1]!)));
  for (const t of tables) for (const c of [...t.columns, ...(t.extraColumns ?? [])]) if (c.sortBy && !columns.get(t.name)!.has(c.sortBy)) errors.push(`${t.name}[${c.name}] sorts by unknown column ${c.sortBy}`);
  const measureNames = new Set(measures.map((m) => m.name));
  const seen = new Set<string>();
  for (const m of measures) {
    if (seen.has(m.name)) errors.push(`measure ${m.name} is defined twice`);
    seen.add(m.name);
    for (const ref of m.expression.matchAll(/(?<![\w'])\[([^\]@][^\]]*)\]/g)) if (!measureNames.has(ref[1]!)) errors.push(`measure ${m.name} uses unknown measure [${ref[1]}]`);
    for (const ref of m.expression.matchAll(/\b(\w+)\[([^\]]+)\]/g)) if (!columns.get(ref[1]!)?.has(ref[2]!)) errors.push(`measure ${m.name} uses unknown column ${ref[1]}[${ref[2]}]`);
  }
  for (const [ft, fc, tt, tc] of RELATIONSHIPS) {
    if (!columns.get(ft)?.has(fc)) errors.push(`relationship from unknown column ${ft}[${fc}]`);
    if (!columns.get(tt)?.has(tc)) errors.push(`relationship to unknown column ${tt}[${tc}]`);
  }
  const checkField = (where: string, f: Field) => {
    if (f.kind === "measure" && !measureNames.has(f.name)) errors.push(`${where}: unknown measure ${f.name}`);
    if (f.kind === "column" && !columns.get(f.table)?.has(f.name)) errors.push(`${where}: unknown column ${f.table}[${f.name}]`);
  };
  const refs = (x: unknown): string[] => (x && typeof x === "object"
    ? Object.entries(x).flatMap(([k, v]) => (k === "Measure" ? [(v as { Property: string }).Property] : refs(v)))
    : []);
  for (const p of PAGES) {
    const visuals = [...chrome(p), ...p.visuals];
    const ids = visuals.map((v) => v.id).filter(Boolean);
    if (new Set(ids).size !== ids.length) errors.push(`${p.name}: visual ids repeat`);
    for (const v of visuals) {
      for (const f of [...Object.values(v.roles ?? {}).flat(), ...(v.sort ?? []).map((x) => x.field)]) checkField(p.name, f);
      if (v.title && typeof v.title !== "string") checkField(p.name, v.title);
      for (const m of refs(v.objects)) if (!measureNames.has(m)) errors.push(`${p.name}: formatting uses unknown measure ${m}`);
      for (const f of [...(v.filters ?? []), ...(p.filters ?? [])]) {
        if (f.measure ? !measureNames.has(f.column) : !columns.get(f.table)?.has(f.column)) errors.push(`${p.name}: filter on unknown ${f.measure ? "measure" : "column"} ${f.table}[${f.column}]`);
      }
      for (const src of v.noFilterFrom ?? []) if (!ids.includes(src)) errors.push(`${p.name}: interaction from unknown visual ${src}`);
      // Columns wider than the visual (less its padding and scrollbar) add a horizontal scrollbar.
      if (v.widths) {
        const sum = Object.values(v.widths).reduce((a, b) => a + b, 0);
        if (sum > v.box.w - 28) errors.push(`${p.name}: columns of ${v.id} are ${sum} px wide, more than ${v.box.w - 28}`);
      }
      for (const box of [v.box]) if (box.x < 0 || box.y < 0 || box.x + box.w > 1280 || box.y + box.h > 720) errors.push(`${p.name}: visual ${v.id ?? v.type} is off the page`);
    }
  }
  if (errors.length) throw new Error(`Power BI build failed:\n- ${errors.join("\n- ")}`);
}

function write(dir: string, files: Record<string, string | Buffer>) {
  // Replace the generated files but keep Power BI Desktop's local .pbi folder (cache and editor settings).
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (n !== ".pbi") rmSync(join(dir, n), { recursive: true, force: true });
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

export function buildPowerBi(options: { write?: boolean } = {}) {
  const loaded = readQueries();
  addSteps(loaded);
  const tables = [...loaded, ...SELECTION_TABLES];
  const measures = readMeasures();
  check(tables, measures);
  const model = buildModel(tables, measures);
  const svgs = backgrounds();
  if (options.write !== false) {
    mkdirSync(BG_DIR, { recursive: true });
    for (const [id, svg] of Object.entries(svgs)) writeFileSync(join(BG_DIR, `${id}.svg`), svg);
  }
  const report = buildReport();
  if (options.write !== false) {
    write(MODEL_DIR, model);
    write(REPORT_DIR, report);
    writeFileSync(join(OUT, `${NAME}.pbip`), json({
      $schema: `${SCHEMA}/pbip/pbipProperties/1.0.0/schema.json`,
      version: "1.0",
      artifacts: [{ report: { path: `${NAME}.Report` } }],
      settings: { enableAutoRecovery: true },
    }));
  }
  return { tables, measures, model, report, svgs, pages: PAGES };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = buildPowerBi();
  const visuals = Object.keys(r.report).filter((k) => k.endsWith("visual.json")).length;
  console.log(`Power BI project written to powerbi/${NAME}.pbip: ${r.tables.length + 2} tables, ${RELATIONSHIPS.length} relationships, ${r.measures.length} measures, ${r.pages.length} pages, ${visuals} visuals.`);
}
