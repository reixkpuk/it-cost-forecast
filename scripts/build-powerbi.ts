/**
 * Builds the Power BI report as a Power BI Project (PBIP): a TMDL semantic model and a PBIR report, both plain
 * text, that Power BI Desktop opens directly (File > Open > powerbi/ITCostForecast.pbip).
 *
 * Sources of truth, both reviewed: powerbi/queries.pq (tables, columns and types) and powerbi/measures.dax
 * (every measure). This script adds the date table, the selection tables (compare_version, message_line, walk_step,
 * gap_step, mix_basis), a few Power Query steps, the relationships, the theme and the eleven report pages.
 *
 *   npm run build:powerbi
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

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
const TEXT_MEASURE = /(Cycle|Compare To|Header|Text|Title|Color|Message|Status|Data As Of|Gap Closure)$|^(Title|Message) /;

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
    AddIsActual = Table.AddColumn(AddPeriod, "IsActual", each [Date] <= LastActual, type logical)
in
    AddIsActual`, 3)}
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
interface FilterSpec { table: string; column: string; values: Value[]; locked?: boolean; exclude?: boolean }

/** A literal in a filter: text in quotes, whole numbers as Int64 (the Year columns), booleans as is. */
const filterLiteral = (v: Value) =>
  ({ Literal: { Value: typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "number" ? `${v}L` : String(v) } });

function filterCondition(f: FilterSpec) {
  const inCondition = { In: { Expressions: [{ Column: { Expression: { SourceRef: { Source: "t" } }, Property: f.column } }], Values: f.values.map((v) => [filterLiteral(v)]) } };
  return { Version: 2, From: [{ Name: "t", Entity: f.table, Type: 0 }], Where: [{ Condition: f.exclude ? { Not: { Expression: inCondition } } : inCondition }] };
}

function filterContainer(name: string, f: FilterSpec) {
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
  /** Tables: column widths in pixels, by query reference (table.field). */
  widths?: Record<string, number>;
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
  filters?: FilterSpec[];
  visuals: VisualSpec[];
}

// Layout: a navigation rail on the left (0-152), content from x 168 to 1264 on a 1280 x 720 page.
const X0 = 168;
const CW = 1096;
const TOP = 172;
const BOTTOM = 680;

// Colours: blue = actuals and the selected cycle, orange = the comparison, grey = budget; red and green only
// for cost above or below a reference. Slots 1-3 pass the dataviz palette check (3:1 on white, colour-blind safe).
const NAVY = "#1B2A41";
const BLUE = "#257de0";
const ORANGE = "#d2561a";
const TEAL = "#008f74";
const GRAY = "#8a8a8a";
const RED = "#C4314B";
const GREEN = "#107C10";
const INK = "#242424";
const MUTED = "#5F6670";

const color = (hex: string) => ({ solid: { color: lit(hex) } });
const colorBy = (measure: string) => ({ solid: { color: { expr: fieldExpr(mea(measure)) } } });
const everyPoint = { data: [{ dataViewWildcard: { matchingOption: 1 } }] };

/** Series colours (and dashes) of a line, column or combo chart, by measure. */
function seriesStyle(series: [Field, string, ("dashed" | "dotted")?][]) {
  const dashed = series.filter((s) => s[2]);
  return {
    dataPoint: series.map(([f, hex]) => ({ properties: { fill: color(hex) }, selector: { metadata: queryRef(f) } })),
    ...(dashed.length ? { lineStyles: dashed.map(([f, , style]) => ({ properties: { lineStyle: lit(style!) }, selector: { metadata: queryRef(f) } })) } : {}),
  };
}

/** Bars coloured by a colour measure (one colour per bar). */
const barColorBy = (measure: string) => ({ dataPoint: [{ properties: { fill: colorBy(measure) }, selector: everyPoint }] });

/** Table or matrix: font colour of one value column from a colour measure. */
const fontColorBy = (column: Field, measure: string) =>
  ({ properties: { fontColor: colorBy(measure) }, selector: { ...everyPoint, metadata: queryRef(column) } });

/** Show values in $M with one decimal (display units 1,000,000). */
const MILLIONS = { labelDisplayUnits: lit(1000000), labelPrecision: lit(1) };
const dataLabels = { labels: [{ properties: { show: lit(true), ...MILLIONS } }] };
const isMoney = (f: Field) => f.kind === "measure" && f.name.endsWith("USD");
/** Data labels on every series but one (a flat budget line needs no label at every point). */
const labelsExcept = (f: Field) => ({ labels: [...dataLabels.labels, { properties: { showSeries: lit(false) }, selector: { metadata: queryRef(f) } }] });

// Waterfalls of cost: an increase is bad (red), a decrease good (green).
const costWaterfall = { sentimentColors: [{ properties: { increaseFill: color(RED), decreaseFill: color(GREEN), totalFill: color(NAVY) } }], ...dataLabels };

const FOOTNOTE = "Example Inc is an imagined company: all data is generated.  Amounts in USD, $M = millions.  Gross IT cost = before capitalizing internal software (IGCS), the budget basis.";

/** Tight padding for one-line text (scope line, footer): the theme's 8 px top and bottom would clip it. */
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
          paragraphs: paragraphs.map((p) => ({ textRuns: [{ value: p.text, textStyle: { fontSize: `${p.size}pt`, color: p.color, ...(p.bold ? { fontWeight: "bold" } : {}) } }] })),
        },
      }],
    },
  };
}

/** KPI card: label as the title, the value large; optional colour measure for the value. */
function kpi(box: Box, f: Field, label: string, opts: { colorBy?: string; size?: number; filters?: FilterSpec[] } = {}): VisualSpec {
  return {
    type: "card",
    box,
    roles: { Values: [f] },
    title: label,
    // One line only: a wrapped label pushes the value out of the card.
    container: { title: { fontSize: lit(9), fontColor: color(MUTED), titleWrap: lit(false) } },
    objects: {
      labels: [{ properties: { fontSize: lit(opts.size ?? 19), ...(isMoney(f) ? MILLIONS : { labelDisplayUnits: lit(1) }), color: opts.colorBy ? colorBy(opts.colorBy) : color(NAVY) } }],
      categoryLabels: [{ properties: { show: lit(false) } }],
    },
    filters: opts.filters,
  };
}

interface KpiItem { f: Field; label: string; colorBy?: string; size?: number; filters?: FilterSpec[] }

/** A row of KPI cards across the content width. */
function kpiRow(items: KpiItem[], y = 92, h = 72): VisualSpec[] {
  const gap = 12;
  const w = (CW - gap * (items.length - 1)) / items.length;
  // About 6.2 px a character at 9 pt, less 20 px padding: a longer label would not fit on one line.
  const max = Math.floor((w - 20) / 6.2);
  for (const it of items) if (it.label.length > max) throw new Error(`KPI label "${it.label}" is longer than ${max} characters`);
  return items.map((it, i) => kpi({ x: X0 + i * (w + gap), y, w, h }, it.f, it.label, it));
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
    objects: {
      data: [{ properties: { mode: lit("Dropdown") } }],
      // Single choice where the page needs one value (cycle, year, scenario); filters start with everything.
      selection: [{ properties: opts.multi ? { selectAllCheckboxEnabled: lit(true) } : { strictSingleSelect: lit(true) } }],
      header: [{ properties: { show: lit(true), fontColor: color(MUTED), textSize: lit(9) } }],
      ...(opts.initial !== undefined ? { general: [{ properties: { filter: { filter: filterCondition({ table: f.table, column: f.name, values: [opts.initial] }) } } }] } : {}),
    },
  };
}

/** The synced slicers of the cycle pages: which cycle, compared with what, which year. */
const cycleSlicers = (): VisualSpec[] => [
  dropdown({ x: 800, y: 2, w: 150, h: 58 }, col("dim_forecast_version", "version", "Forecast cycle"), { id: "slicer_cycle", initial: "FC-2026-11", sync: "cycle", descending: true }),
  dropdown({ x: 958, y: 2, w: 150, h: 58 }, col("compare_version", "compare_to", "Compare to"), { id: "slicer_compare", initial: "Previous cycle", sync: "compare" }),
  dropdown({ x: 1116, y: 2, w: 148, h: 58 }, col("DimDate", "Year", "Year"), { id: "slicer_year", initial: 2027, sync: "year", filters: [{ table: "DimDate", column: "Year", values: [2026, 2027] }] }),
];

/** One-line strip under the title: the cycle header (a text measure) on cycle pages. */
const cycleStrip = (): VisualSpec => ({
  type: "multiRowCard",
  id: "cycle_header",
  box: { x: X0, y: 60, w: CW, h: 26 },
  roles: { Values: [mea("Cycle Header", "Cycle")] },
  container: { title: { show: lit(false) }, background: { show: lit(false) }, border: { show: lit(false) }, padding: { top: lit(0), bottom: lit(0), left: lit(10), right: lit(0) } },
  objects: {
    // A multi-row card shows a single text field as its card title.
    cardTitle: [{ properties: { fontSize: lit(9), color: color(NAVY) } }],
    dataLabels: [{ properties: { fontSize: lit(9), color: color(NAVY) } }],
    categoryLabels: [{ properties: { show: lit(false) } }],
    card: [{ properties: { barShow: lit(false) } }],
  },
});

/** The chrome every page shares: brand, page navigator, title, footer. */
function chrome(p: PageSpec): VisualSpec[] {
  const out: VisualSpec[] = [
    {
      ...textbox({ x: 0, y: 0, w: 152, h: 72 }, [
        { text: "Example Inc", size: 13, bold: true, color: "#FFFFFF" },
        { text: "IT cost forecast", size: 9, color: "#C9D3E0" },
      ], "brand"),
      container: { background: { show: lit(true), color: color(NAVY), transparency: lit(0) }, padding: { top: lit(14), left: lit(16), right: lit(8), bottom: lit(4) } },
    },
    {
      type: "pageNavigator",
      id: "nav",
      box: { x: 0, y: 72, w: 152, h: 648 },
      container: { background: { show: lit(true), color: color(NAVY), transparency: lit(0) }, padding: { top: lit(4), left: lit(8), right: lit(8), bottom: lit(8) } },
      objects: {
        layout: [{ properties: { orientation: lit(1), cellPadding: lit(4) } }],
        shape: [{ properties: { tileShape: lit("rectangle"), roundEdge: lit(4) } }],
        text: [
          { properties: { fontSize: lit(9), fontColor: color("#DCE3EE"), alignment: lit("left"), leftMargin: lit(10), rightMargin: lit(4) }, selector: { id: "default" } },
          { properties: { fontSize: lit(9), fontColor: color("#FFFFFF"), bold: lit(true), alignment: lit("left"), leftMargin: lit(10), rightMargin: lit(4) }, selector: { id: "selected" } },
          { properties: { fontColor: color("#FFFFFF") }, selector: { id: "hover" } },
        ],
        fill: [
          { properties: { show: lit(true) } },
          { properties: { fillColor: color(NAVY), transparency: lit(0) }, selector: { id: "default" } },
          { properties: { fillColor: color("#2D4263"), transparency: lit(0) }, selector: { id: "hover" } },
          // A darker blue than the chart blue: white 9 pt text on it needs 4.5:1 (WCAG AA); #0F6CBD gives 5.4:1.
          { properties: { fillColor: color("#0F6CBD"), transparency: lit(0) }, selector: { id: "selected" } },
        ],
        outline: [{ properties: { show: lit(false) } }],
        accentBar: [{ properties: { show: lit(false) } }, { properties: { show: lit(false) }, selector: { id: "selected" } }],
      },
    },
    textbox({ x: X0, y: 0, w: 620, h: 60 }, [
      { text: p.title, size: 15, bold: true, color: NAVY },
      { text: p.subtitle, size: 9, color: MUTED },
    ], "title"),
  ];
  if (p.cycle) out.push(cycleStrip(), ...cycleSlicers());
  else if (p.scope) out.push(textbox({ x: X0, y: 62, w: CW, h: 26 }, [{ text: p.scope, size: 9, color: MUTED }], "scope", TIGHT));
  out.push(textbox({ x: X0, y: 690, w: CW, h: 24 }, [{ text: FOOTNOTE, size: 8, color: MUTED }], "footer", TIGHT));
  return out;
}

const PAGES: PageSpec[] = [
  {
    id: "p01_summary",
    name: "Executive summary",
    title: "IT cost outlook: executive summary",
    subtitle: "Where the full year lands against budget, what changed since the last cycle, and how the gap closes.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Full-year outlook" },
        { f: mea("Outlook vs Budget USD"), label: "Outlook vs budget", colorBy: "Gap Color" },
        { f: mea("Outlook vs Budget %"), label: "Outlook vs budget %", colorBy: "Gap Color" },
        { f: mea("Movement vs Compare USD"), label: "Change vs comparison", colorBy: "Movement Color" },
        { f: mea("Outlook Growth %"), label: "Growth on prior year" },
        { f: mea("Remaining Gap USD"), label: "Gap after levers, R&O" },
      ]),
      {
        // Three wrapped rows of text; no header icons, they take a row of their own above the table.
        type: "tableEx", id: "messages", box: { x: X0, y: TOP, w: CW, h: 192 },
        container: { visualHeader: { show: lit(false) }, padding: { top: lit(4), bottom: lit(4), left: lit(10), right: lit(10) } },
        roles: { Values: [col("message_line", "topic", "Key messages"), mea("Key Message", " ")] },
        sort: [{ field: col("message_line", "topic"), direction: "Ascending" }],
        widths: { "message_line.topic": 110, "_Measures.Key Message": 960 },
        objects: {
          columnHeaders: [{ properties: { show: lit(false) } }],
          values: [{ properties: { wordWrap: lit(true), fontSize: lit(10) } }, { properties: { fontColor: color(NAVY), bold: lit(true) }, selector: { metadata: "message_line.topic" } }],
          total: [{ properties: { totals: lit(false) } }],
          grid: [{ properties: { gridHorizontal: lit(false), rowPadding: lit(3) } }],
        },
      },
      {
        type: "waterfallChart", id: "gap_closure", box: { x: X0, y: 376, w: 360, h: BOTTOM - 376 }, title: mea("Title Gap Closure"),
        roles: { Category: [col("gap_step", "step", "Step")], Y: [mea("Gap Step Value USD", "Effect on the gap")] },
        sort: [{ field: col("gap_step", "step"), direction: "Ascending" }],
        objects: costWaterfall,
      },
      {
        type: "clusteredBarChart", id: "gap_by_group", box: { x: X0 + 372, y: 376, w: 352, h: BOTTOM - 376 }, title: "Outlook vs budget by P&L group",
        roles: { Category: [col("dim_account", "pl_group", "P&L group")], Y: [mea("Outlook vs Budget USD", "Outlook vs budget")] },
        sort: [{ field: mea("Outlook vs Budget USD"), direction: "Descending" }],
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        objects: { ...barColorBy("Gap Color"), ...dataLabels, legend: [{ properties: { show: lit(false) } }] },
      },
      {
        type: "lineChart", id: "evolution", box: { x: X0 + 736, y: 376, w: 360, h: BOTTOM - 376 }, title: mea("Title Evolution"),
        roles: { Category: [col("dim_forecast_version", "version", "Cycle")], Y: [mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget")] },
        sort: [{ field: col("dim_forecast_version", "version"), direction: "Ascending" }],
        noFilterFrom: ["slicer_cycle"],
        objects: { ...seriesStyle([[mea("Outlook Gross USD"), BLUE], [mea("Budget USD"), GRAY, "dashed"]]), ...labelsExcept(mea("Budget USD")) },
      },
    ],
  },
  {
    id: "p02_outlook",
    name: "Full-year outlook",
    title: "Full-year outlook against budget",
    subtitle: "Actuals to the cutoff plus the cycle's forecast, by month and by account. Positive = above budget.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Outlook, gross IT cost" },
        { f: mea("Budget USD"), label: "Budget" },
        { f: mea("Outlook vs Budget USD"), label: "Outlook vs budget", colorBy: "Gap Color" },
        { f: mea("Compare Outlook USD"), label: "Comparison outlook" },
        { f: mea("Outlook Range Text"), label: "Likely range, P10 to P90", size: 14 },
      ]),
      {
        type: "lineStackedColumnComboChart", id: "by_month", box: { x: X0, y: TOP, w: 590, h: BOTTOM - TOP }, title: mea("Title Outlook Chart"),
        roles: {
          Category: [col("DimDate", "Month Start", "Month")],
          Y: [mea("Cycle Actuals USD", "Actuals"), mea("Forecast Gross USD", "Forecast")],
          Y2: [mea("Budget USD", "Budget"), mea("Compare Outlook USD", "Comparison")],
        },
        objects: {
          ...seriesStyle([[mea("Cycle Actuals USD"), BLUE], [mea("Forecast Gross USD"), TEAL], [mea("Budget USD"), GRAY, "dashed"], [mea("Compare Outlook USD"), ORANGE]]),
          valueAxis: [{ properties: { secShow: lit(false) } }],
        },
      },
      {
        type: "tableEx", id: "by_account", box: { x: X0 + 602, y: TOP, w: 494, h: BOTTOM - TOP }, title: "Where the gap comes from, by account (largest first)",
        roles: {
          Values: [col("dim_account", "name", "Account"), mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget"), mea("Outlook vs Budget USD", "vs budget"), mea("Movement vs Compare USD", "vs comparison")],
        },
        sort: [{ field: mea("Outlook vs Budget USD"), direction: "Descending" }],
        filters: [{ table: "dim_account", column: "pl_group", values: ["Capitalization"], exclude: true }],
        widths: { "dim_account.name": 150, "_Measures.Outlook Gross USD": 72, "_Measures.Budget USD": 72, "_Measures.Outlook vs Budget USD": 72, "_Measures.Movement vs Compare USD": 84 },
        objects: { values: [fontColorBy(mea("Outlook vs Budget USD"), "Gap Color"), fontColorBy(mea("Movement vs Compare USD"), "Movement Color")], grid: [{ properties: { rowPadding: lit(5) } }] },
      },
    ],
  },
  {
    id: "p03_cycles",
    name: "Forecast cycles",
    title: "Forecast cycles: how the outlook moves month to month",
    subtitle: "FP&A locks a forecast cycle every month. Pick a cycle and a comparison; the walk explains the change.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Outlook in the selected cycle" },
        { f: mea("Compare Outlook USD"), label: "Outlook in the comparison" },
        { f: mea("Movement vs Compare USD"), label: "Change", colorBy: "Movement Color" },
        { f: mea("Movement vs Compare %"), label: "Change %", colorBy: "Movement Color" },
        { f: mea("Walk FX USD"), label: "of which FX translation" },
      ]),
      {
        type: "lineChart", id: "evolution", box: { x: X0, y: TOP, w: 440, h: 248 }, title: mea("Title Evolution"),
        roles: { Category: [col("dim_forecast_version", "version", "Cycle")], Y: [mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget")] },
        sort: [{ field: col("dim_forecast_version", "version"), direction: "Ascending" }],
        noFilterFrom: ["slicer_cycle"],
        objects: { ...seriesStyle([[mea("Outlook Gross USD"), BLUE], [mea("Budget USD"), GRAY, "dashed"]]), ...labelsExcept(mea("Budget USD")) },
      },
      {
        type: "waterfallChart", id: "walk", box: { x: X0 + 452, y: TOP, w: 644, h: 248 }, title: mea("Title Walk"),
        roles: { Category: [col("walk_step", "step", "Step")], Y: [mea("Walk Value USD", "Change")] },
        sort: [{ field: col("walk_step", "step"), direction: "Ascending" }],
        objects: { ...costWaterfall, categoryAxis: [{ properties: { fontSize: lit(8) } }] },
      },
      {
        type: "clusteredBarChart", id: "by_portfolio", box: { x: X0, y: TOP + 260, w: 540, h: BOTTOM - TOP - 260 }, title: mea("Title Movement By Portfolio"),
        roles: { Category: [col("dim_portfolio", "name", "Portfolio")], Y: [mea("Movement vs Compare USD", "Change")] },
        sort: [{ field: mea("Movement vs Compare USD"), direction: "Descending" }],
        objects: { ...barColorBy("Movement Color"), ...dataLabels },
      },
      {
        type: "tableEx", id: "cycles", box: { x: X0 + 552, y: TOP + 260, w: 544, h: BOTTOM - TOP - 260 }, title: "Locked cycles: outlook and change on the previous cycle",
        roles: {
          Values: [
            col("dim_forecast_version", "version", "Cycle"), col("dim_forecast_version", "status", "Status"),
            mea("Outlook Gross USD", "Outlook"), mea("Outlook vs Budget USD", "vs budget"), mea("Change vs Previous Cycle USD", "vs previous cycle"),
          ],
        },
        sort: [{ field: col("dim_forecast_version", "version"), direction: "Descending" }],
        noFilterFrom: ["slicer_cycle", "slicer_compare"],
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
    subtitle: "Each scenario is the version of record plus named drivers, each measured on its own. + = profit up.",
    scope: "FY2027 on the version of record FC-2026-11. Pick a scenario at the top right; the table compares all four.",
    // Both filters are locked: the cards read DimDate, the bridge reads its own year, and they must not part.
    filters: [{ table: "DimDate", column: "Year", values: [2027], locked: true }, { table: "fact_scenario_bridge", column: "year", values: [2027], locked: true }],
    visuals: [
      dropdown({ x: 1064, y: 2, w: 200, h: 58 }, col("dim_scenario", "name", "Scenario"), { id: "slicer_scenario", initial: "Downside" }),
      ...kpiRow([
        { f: mea("Scenario IT Cost in EBITDA USD"), label: "IT cost in EBITDA" },
        { f: mea("Scenario vs Base USD"), label: "Gross IT cost vs Base", colorBy: "Scenario Color" },
        { f: mea("Scenario EBITDA Effect Total USD"), label: "EBITDA effect vs Base" },
        { f: mea("Scenario EBIT Effect Total USD"), label: "EBIT effect vs Base" },
        { f: mea("Scenario Gross vs Budget USD"), label: "Gross IT cost vs budget" },
      ]),
      {
        type: "waterfallChart", id: "bridge", box: { x: X0, y: TOP, w: 540, h: 262 }, title: "EBITDA bridge from the Base, by driver (+ = profit up)",
        roles: { Category: [col("fact_scenario_bridge", "step_label", "Driver")], Y: [mea("Scenario EBITDA Effect USD", "EBITDA effect")] },
        sort: [{ field: col("fact_scenario_bridge", "step_label"), direction: "Ascending" }],
        objects: { sentimentColors: [{ properties: { increaseFill: color(GREEN), decreaseFill: color(RED), totalFill: color(NAVY) } }], ...dataLabels },
      },
      {
        type: "lineChart", id: "by_month", box: { x: X0 + 552, y: TOP, w: 544, h: 262 }, title: "IT cost in EBITDA by month: scenario against the Base",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Base IT Cost in EBITDA USD", "Base"), mea("Scenario IT Cost in EBITDA USD", "Scenario")] },
        objects: seriesStyle([[mea("Base IT Cost in EBITDA USD"), GRAY, "dashed"], [mea("Scenario IT Cost in EBITDA USD"), BLUE]]),
      },
      {
        type: "tableEx", id: "all_scenarios", box: { x: X0, y: TOP + 274, w: CW, h: BOTTOM - TOP - 274 }, title: "All scenarios side by side",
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
          "dim_scenario.name": 96, "_Measures.Scenario IT Cost in EBITDA USD": 96, "_Measures.Scenario vs Base USD": 80, "_Measures.Scenario EBITDA Effect Total USD": 80,
          "_Measures.Scenario EBIT Effect Total USD": 72, "_Measures.Scenario Gross vs Budget USD": 92, "dim_scenario.drivers": 520,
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
    scope: "FY2027, version of record FC-2026-11. Expected = amount x probability. Best case = all opportunities and no risks; worst case = the reverse.",
    filters: [{ table: "DimDate", column: "Year", values: [2027], locked: true }],
    visuals: [
      ...kpiRow([
        { f: mea("Base IT Cost in EBITDA USD"), label: "Version of record" },
        { f: mea("Outlook Expected USD"), label: "Expected (weighted)" },
        { f: mea("Outlook Best Case USD"), label: "Best case" },
        { f: mea("Outlook Worst Case USD"), label: "Worst case" },
        { f: mea("Net Expected R&O USD"), label: "Net expected effect" },
      ]),
      {
        type: "clusteredBarChart", id: "by_item", box: { x: X0, y: TOP, w: 400, h: BOTTOM - TOP }, title: "Expected cost effect by item (risk +, opportunity -)",
        roles: { Category: [col("log_risks_opportunities", "title", "Item")], Y: [mea("Net Expected R&O USD", "Expected effect")] },
        sort: [{ field: mea("Net Expected R&O USD"), direction: "Descending" }],
        objects: { ...barColorBy("R&O Color"), ...dataLabels },
      },
      {
        type: "tableEx", id: "register", box: { x: X0 + 412, y: TOP, w: 684, h: BOTTOM - TOP }, title: "The register",
        roles: { Values: [col("log_risks_opportunities", "item_id", "ID"), col("log_risks_opportunities", "type", "Type"), col("log_risks_opportunities", "title", "Item"), col("log_risks_opportunities", "owner", "Owner"), mea("R&O Amount USD", "If it happens"), col("log_risks_opportunities", "probability", "Probability"), mea("Net Expected R&O USD", "Expected")] },
        widths: {
          "log_risks_opportunities.item_id": 44, "log_risks_opportunities.type": 86, "log_risks_opportunities.title": 190, "log_risks_opportunities.owner": 120,
          "_Measures.R&O Amount USD": 74, "log_risks_opportunities.probability": 76, "_Measures.Net Expected R&O USD": 72,
        },
        objects: { values: [fontColorBy(mea("Net Expected R&O USD"), "R&O Color"), { properties: { wordWrap: lit(true) } }] },
      },
    ],
  },
  {
    id: "p06_portfolio",
    name: "Portfolio view",
    title: "Portfolio view: run, change and products",
    subtitle: "The outlook by shared investment: run (RTB), change (CTB) and products, against budget.",
    cycle: true,
    visuals: [
      ...kpiRow([
        { f: mea("Outlook Gross USD"), label: "Run the business (RTB)", filters: [{ table: "dim_portfolio", column: "type", values: ["RTB"] }] },
        { f: mea("Outlook Gross USD"), label: "Change the business (CTB)", filters: [{ table: "dim_portfolio", column: "type", values: ["CTB"] }] },
        { f: mea("Outlook Gross USD"), label: "Products", filters: [{ table: "dim_portfolio", column: "type", values: ["Product"] }] },
        { f: mea("Change Share %"), label: "CTB share of the outlook" },
        { f: mea("Outlook vs Budget USD"), label: "All portfolios vs budget", colorBy: "Gap Color" },
      ]),
      {
        type: "clusteredBarChart", id: "gap_by_portfolio", box: { x: X0, y: TOP, w: 420, h: BOTTOM - TOP }, title: mea("Title Gap By Portfolio"),
        roles: { Category: [col("dim_portfolio", "name", "Portfolio")], Y: [mea("Outlook vs Budget USD", "Outlook vs budget")] },
        sort: [{ field: mea("Outlook vs Budget USD"), direction: "Descending" }],
        objects: { ...barColorBy("Gap Color"), ...dataLabels },
      },
      {
        type: "hundredPercentStackedColumnChart", id: "mix", box: { x: X0 + 432, y: TOP, w: 664, h: 236 }, title: "Run, change and product mix (excluding unallocated)",
        roles: { Category: [col("mix_basis", "basis", "Basis")], Series: [col("dim_portfolio", "type", "Portfolio type")], Y: [mea("Mix Value USD", "Cost")] },
        sort: [{ field: col("mix_basis", "basis"), direction: "Ascending" }],
        filters: [{ table: "dim_portfolio", column: "type", values: ["Unallocated"], exclude: true }],
        noFilterFrom: ["slicer_year"],
        objects: { labels: [{ properties: { show: lit(true) } }] },
      },
      {
        type: "tableEx", id: "portfolios", box: { x: X0 + 432, y: TOP + 248, w: 664, h: BOTTOM - TOP - 248 }, title: "Portfolios: outlook, budget and change",
        roles: {
          Values: [
            col("dim_portfolio", "name", "Portfolio"), col("dim_portfolio", "type", "Type"), col("dim_portfolio", "owner", "Owner"),
            mea("Outlook Gross USD", "Outlook"), mea("Budget USD", "Budget"), mea("Outlook vs Budget USD", "vs budget"), mea("Movement vs Compare USD", "Change"),
          ],
        },
        sort: [{ field: mea("Outlook Gross USD"), direction: "Descending" }],
        objects: { values: [fontColorBy(mea("Outlook vs Budget USD"), "Gap Color"), fontColorBy(mea("Movement vs Compare USD"), "Movement Color")] },
      },
    ],
  },
  {
    id: "p07_actuals",
    name: "Actuals vs budget",
    title: "Actuals vs budget, 2026 year to date",
    subtitle: "Reconciled actuals against the budget for the same months. Positive variance = overspend.",
    scope: "2026, actuals to Nov 2026 (reconciled to the source GL). Filter by region or portfolio type at the top right.",
    filters: [{ table: "DimDate", column: "Year", values: [2026] }],
    visuals: [
      dropdown({ x: 958, y: 2, w: 150, h: 58 }, col("dim_entity", "region", "Region"), { id: "slicer_region", multi: true }),
      dropdown({ x: 1116, y: 2, w: 148, h: 58 }, col("dim_portfolio", "type", "Portfolio type"), { id: "slicer_type", multi: true }),
      ...kpiRow([
        { f: mea("Actuals YTD USD"), label: "Actuals YTD" },
        { f: mea("Budget YTD USD"), label: "Budget YTD" },
        { f: mea("Variance YTD USD"), label: "Variance YTD (+ = overspend)", colorBy: "Variance YTD Color" },
        { f: mea("Variance YTD %"), label: "Variance YTD %", colorBy: "Variance YTD Color" },
      ]),
      {
        type: "lineChart", id: "by_month", box: { x: X0, y: TOP, w: 540, h: 248 }, title: "Actuals and budget by month",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Actuals USD", "Actuals"), mea("Budget to Date USD", "Budget")] },
        objects: seriesStyle([[mea("Actuals USD"), BLUE], [mea("Budget to Date USD"), GRAY, "dashed"]]),
      },
      {
        type: "clusteredColumnChart", id: "variance_by_month", box: { x: X0, y: TOP + 260, w: 540, h: BOTTOM - TOP - 260 }, title: "Variance by month (+ = overspend)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Variance USD", "Variance")] },
        objects: { ...barColorBy("Variance Color"), ...dataLabels },
      },
      {
        type: "clusteredBarChart", id: "variance_by_account", box: { x: X0 + 552, y: TOP + 290, w: 544, h: BOTTOM - TOP - 290 }, title: "Where the variance comes from: by account, year to date",
        roles: { Category: [col("dim_account", "name", "Account")], Y: [mea("Variance USD", "Variance")] },
        sort: [{ field: mea("Variance USD"), direction: "Descending" }],
        objects: { ...barColorBy("Variance Color"), ...dataLabels, legend: [{ properties: { show: lit(false) } }] },
      },
      {
        type: "pivotTable", id: "by_function", box: { x: X0 + 552, y: TOP, w: 544, h: 278 }, title: "By IT function (expand for P&L group)",
        roles: { Rows: [col("dim_cost_center", "it_function", "IT function"), col("dim_account", "pl_group", "P&L group")], Values: [mea("Actuals USD", "Actuals"), mea("Budget to Date USD", "Budget"), mea("Variance USD", "Variance"), mea("Variance %", "Variance %")] },
        objects: { values: [fontColorBy(mea("Variance USD"), "Variance Color"), fontColorBy(mea("Variance %"), "Variance Color")] },
      },
    ],
  },
  {
    id: "p08_igcs",
    name: "IGCS capitalization",
    title: "Capitalized software (IGCS, IAS 38)",
    subtitle: "Development cost capitalized from time tracking, its EBITDA effect and the amortization after.",
    scope: "Cards: actuals 2026. Amortization outlook: the plan of the version of record from Dec 2026.",
    visuals: [
      ...kpiRow([
        { f: mea("Capitalized USD"), label: "Capitalized (EBITDA up)" },
        { f: mea("IGCS Amortization USD"), label: "Amortization" },
        { f: mea("IGCS Impairment USD"), label: "Impairment (IAS 36)" },
        { f: mea("EBIT Effect of IGCS USD"), label: "Net effect on EBIT" },
        { f: mea("Capitalization Rate"), label: "Share of IT cost capitalized" },
      ].map((k) => ({ ...k, filters: [{ table: "DimDate", column: "Year", values: [2026] }] }))),
      {
        type: "clusteredColumnChart", id: "by_month", box: { x: X0, y: TOP, w: 640, h: BOTTOM - TOP }, title: "Capitalized and amortized by month, 2025-2026 (actuals)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Capitalized USD", "Capitalized"), mea("IGCS Amortization USD", "Amortization")] },
        filters: [{ table: "DimDate", column: "Year", values: [2025, 2026] }],
        objects: seriesStyle([[mea("Capitalized USD"), BLUE], [mea("IGCS Amortization USD"), ORANGE]]),
      },
      {
        type: "clusteredColumnChart", id: "outlook", box: { x: X0 + 652, y: TOP, w: 444, h: 236 }, title: "Amortization and impairment outlook by year",
        roles: { Category: [col("DimDate", "Year", "Year")], Y: [mea("Amortization Outlook USD", "Amortization outlook")] },
        objects: { ...seriesStyle([[mea("Amortization Outlook USD"), ORANGE]]), ...dataLabels },
      },
      {
        type: "tableEx", id: "assets", box: { x: X0 + 652, y: TOP + 248, w: 444, h: BOTTOM - TOP - 248 }, title: "IGCS assets",
        roles: { Values: [col("dim_asset", "portfolio_id", "Project"), col("dim_asset", "available_for_use", "Go-live"), col("dim_asset", "useful_life_months", "Life (months)"), col("dim_asset", "status", "Status")] },
        filters: [{ table: "dim_asset", column: "asset_type", values: ["IGCS"] }],
      },
    ],
  },
  {
    id: "p09_showback",
    name: "Showback",
    title: "Who consumes IT? Showback, 2026",
    subtitle: "IT cost charged back to business units by each portfolio's key (users, headcount, tickets, revenue).",
    scope: "2026, actual months.",
    filters: [{ table: "DimDate", column: "Year", values: [2026] }],
    visuals: [
      ...kpiRow([
        { f: mea("Showback USD"), label: "IT cost shown back" },
        { f: mea("Employees (avg)"), label: "Employees, average" },
        { f: mea("IT Cost per Employee (annualized)"), label: "IT cost per employee, annualized" },
      ]),
      {
        type: "clusteredBarChart", id: "by_unit", box: { x: X0, y: TOP, w: 520, h: BOTTOM - TOP }, title: "IT cost by business unit",
        roles: { Category: [col("dim_business_unit", "name", "Business unit")], Y: [mea("Showback USD", "IT cost")] },
        sort: [{ field: mea("Showback USD"), direction: "Descending" }],
        objects: { ...seriesStyle([[mea("Showback USD"), BLUE]]), ...dataLabels },
      },
      {
        type: "pivotTable", id: "by_type", box: { x: X0 + 532, y: TOP, w: 564, h: BOTTOM - TOP }, title: "By business unit and portfolio type (run, change, product)",
        roles: { Rows: [col("dim_business_unit", "name", "Business unit")], Columns: [col("dim_portfolio", "type", "Portfolio type")], Values: [mea("Showback USD", "IT cost")] },
      },
    ],
  },
  {
    id: "p10_accuracy",
    name: "Forecast accuracy",
    title: "How far can we trust the forecast?",
    subtitle: "Backtest at 12 past cutoffs, statistical methods compared, and locked cycles against actuals.",
    scope: "Pick a locked cycle at the top right to see it against the actuals booked since (constant currency).",
    visuals: [
      dropdown({ x: 1114, y: 2, w: 150, h: 58 }, col("dim_forecast_version", "version", "Locked cycle"), { id: "slicer_version", initial: "FC-2026-06" }),
      ...kpiRow([
        { f: mea("Backtest WAPE"), label: "Backtest error of the forecast (WAPE)" },
        { f: mea("Version WAPE"), label: "Selected cycle: error (WAPE)" },
        { f: mea("Version Error %"), label: "Selected cycle: bias (+ = too high)" },
      ]),
      {
        type: "lineChart", id: "version_vs_actual", box: { x: X0, y: TOP, w: 540, h: BOTTOM - TOP }, title: "Selected cycle against actuals (constant currency)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Version Actual USD", "Actual"), mea("Version Forecast Gross USD", "Forecast at lock")] },
        objects: seriesStyle([[mea("Version Actual USD"), BLUE], [mea("Version Forecast Gross USD"), ORANGE, "dashed"]]),
      },
      {
        type: "tableEx", id: "methods", box: { x: X0 + 552, y: TOP, w: 544, h: BOTTOM - TOP }, title: "Statistical methods compared (backtest, 24 months of history)",
        roles: { Values: [col("dim_account", "name", "Account"), col("fact_forecast_accuracy", "method", "Method"), mea("Method Backtest WAPE", "WAPE"), col("fact_forecast_accuracy", "rank", "Rank"), col("fact_forecast_accuracy", "is_selected", "Chosen")] },
        filters: [{ table: "fact_forecast_accuracy", column: "basis", values: ["comparison"] }],
      },
    ],
  },
  {
    id: "p11_reconciliation",
    name: "Reconciliation",
    title: "Can we trust these numbers?",
    subtitle: "The portfolio GL reconciled to the source GL every month by entity, unallocated cost and open keys.",
    scope: "All closed months. The control check must read \"Ties to source GL\" before the numbers are reported.",
    visuals: [
      ...kpiRow([
        { f: mea("Reconciliation Status"), label: "Control check", size: 13 },
        { f: mea("Unallocated USD"), label: "Unallocated cost" },
        { f: mea("Unallocated %"), label: "Unallocated %" },
        { f: mea("Keys Pending Review"), label: "Keys pending review" },
      ]),
      {
        type: "pivotTable", id: "control_totals", exact: true, box: { x: X0, y: TOP, w: 500, h: BOTTOM - TOP }, title: "Control totals by entity: source GL against allocated actuals",
        roles: { Rows: [col("dim_entity", "name", "Entity")], Values: [mea("Source GL USD", "Source GL"), mea("Actuals USD", "Allocated actuals"), mea("Control Difference USD", "Difference")] },
      },
      {
        type: "tableEx", id: "exceptions", box: { x: X0 + 512, y: TOP, w: 584, h: BOTTOM - TOP }, title: "Reconciliation exceptions",
        roles: { Values: [col("fact_recon_exceptions", "entity", "Entity"), col("fact_recon_exceptions", "period", "Month"), col("fact_recon_exceptions", "issue", "Issue"), col("fact_recon_exceptions", "status", "Status"), col("fact_recon_exceptions", "variance_usd", "Variance USD"), col("fact_recon_exceptions", "note", "Note")] },
        widths: {
          "fact_recon_exceptions.entity": 44, "fact_recon_exceptions.period": 58, "fact_recon_exceptions.issue": 100, "fact_recon_exceptions.status": 60,
          "fact_recon_exceptions.variance_usd": 80, "fact_recon_exceptions.note": 222,
        },
        objects: { values: [{ properties: { wordWrap: lit(true) } }] },
      },
    ],
  },
];

function visualName(pageId: string, v: VisualSpec, i: number) {
  return `${pageId}_${v.id ?? `v${String(i + 1).padStart(2, "0")}`}`;
}

function visualJson(name: string, z: number, v: VisualSpec) {
  const queryState = v.roles
    ? Object.fromEntries(Object.entries(v.roles).map(([role, fields]) => [role, { projections: fields.map(projection) }]))
    : undefined;
  const sortDefinition = v.sort
    ? { sort: v.sort.map((s) => ({ field: fieldExpr(s.field), direction: s.direction })), isDefaultSort: false }
    : undefined;
  const titleProps: Record<string, unknown> | undefined = v.title
    ? { show: lit(true), text: typeof v.title === "string" ? lit(v.title) : { expr: fieldExpr(v.title) }, ...(v.container?.title ?? {}) }
    : v.type === "textbox" || v.type === "slicer" || v.type === "pageNavigator" ? v.container?.title : { show: lit(false), ...(v.container?.title ?? {}) };
  // Alt text for screen readers: the visual's title (a card's label), static or from its title measure.
  const altText = v.title ? { general: { altText: typeof v.title === "string" ? lit(v.title) : { expr: fieldExpr(v.title) } } } : {};
  const container = Object.fromEntries(
    Object.entries({ ...(v.container ?? {}), ...altText, ...(titleProps ? { title: titleProps } : {}) }).map(([k, props]) => [k, [{ properties: props }]]),
  );
  // Tables and matrices: money columns in $M, one decimal, like the cards and charts.
  let objects = v.objects;
  if ((v.type === "tableEx" || v.type === "pivotTable") && !v.exact) {
    const money = Object.values(v.roles ?? {}).flat().filter(isMoney);
    if (money.length) objects = { ...objects, columnFormatting: money.map((f) => ({ properties: MILLIONS, selector: { metadata: queryRef(f) } })) };
  }
  if (v.widths) {
    objects = {
      ...objects,
      columnWidth: Object.entries(v.widths).map(([ref, px]) => ({ properties: { value: lit(px) }, selector: { metadata: ref } })),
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

/** Custom theme on top of the base theme: brand colours, smaller titles for a 1280 x 720 page, straight lines. */
const THEME = {
  name: "Example Inc",
  dataColors: [BLUE, ORANGE, TEAL, "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  background: "#FFFFFF",
  foreground: INK,
  tableAccent: BLUE,
  good: GREEN,
  neutral: "#F2A600",
  bad: RED,
  maximum: "#1757ac",
  center: "#efefef",
  minimum: "#ec4647",
  textClasses: {
    callout: { fontFace: "Segoe UI Semibold", fontSize: 19, color: NAVY },
    title: { fontFace: "Segoe UI Semibold", fontSize: 11, color: INK },
    header: { fontFace: "Segoe UI Semibold", fontSize: 10, color: INK },
    label: { fontFace: "Segoe UI", fontSize: 9, color: INK },
  },
  visualStyles: {
    "*": {
      "*": {
        title: [{ show: true, fontSize: 11, fontColor: { solid: { color: INK } }, titleWrap: true }],
        subTitle: [{ show: false }],
        padding: [{ left: 10, top: 8, right: 10, bottom: 8 }],
        spacing: [{ customizeSpacing: true, spaceBelowTitle: 4, spaceAbovePlotArea: 8, spaceBelowSubTitle: 4, verticalSpacing: 2 }],
        border: [{ show: true, width: 1, radius: 6, color: { solid: { color: "#E1E4E8" } } }],
        categoryAxis: [{ fontSize: 9 }],
        valueAxis: [{ fontSize: 9 }],
        labels: [{ fontSize: 9 }],
        legend: [{ show: true, position: "Top", fontSize: 9 }],
      },
    },
    lineChart: { "*": { lineStyles: [{ lineChartType: "linear", strokeWidth: 2 }] } },
    lineStackedColumnComboChart: { "*": { lineStyles: [{ lineChartType: "linear", strokeWidth: 2 }] } },
    pivotTable: { "*": { title: [{ show: true }], columnHeaders: [{ fontSize: 9, fontColor: { solid: { color: MUTED } } }], values: [{ fontSize: 9 }], rowHeaders: [{ fontSize: 9 }] } },
    tableEx: { "*": { title: [{ show: true }], columnHeaders: [{ fontSize: 9, fontColor: { solid: { color: MUTED } } }], values: [{ fontSize: 9 }] } },
    page: { "*": { background: [{ color: { solid: { color: "#F3F4F6" } }, transparency: 0 }], outspace: [{ color: { solid: { color: "#E5E7EB" } } }] } },
  },
};

function buildReport() {
  const files: Record<string, string> = {};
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
      { name: "RegisteredResources", type: "RegisteredResources", items: [{ name: "ExampleIncTheme.json", path: "ExampleIncTheme.json", type: "CustomTheme" }] },
    ],
  });
  files["definition/pages/pages.json"] = json({
    $schema: `${SCHEMA}/item/report/definition/pagesMetadata/1.0.0/schema.json`,
    pageOrder: PAGES.map((p) => p.id),
    activePageName: PAGES[0]!.id,
  });
  for (const p of PAGES) {
    const visuals = [...chrome(p), ...p.visuals];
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
      ...(p.filters ? { filterConfig: { filters: p.filters.map((f, k) => filterContainer(`${p.id}_f${k + 1}`, f)) } } : {}),
      ...(interactions.length ? { visualInteractions: interactions } : {}),
    });
    visuals.forEach((v, i) => {
      files[`definition/pages/${p.id}/visuals/${names[i]}/visual.json`] = json(visualJson(names[i]!, i * 1000, v));
    });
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
  columns.set("DimDate", new Set(["Date", "Year", "Quarter", "Month No", "Month", "Month Start", "Period", "IsActual"]));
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
      for (const f of [...(v.filters ?? []), ...(p.filters ?? [])]) if (!columns.get(f.table)?.has(f.column)) errors.push(`${p.name}: filter on unknown column ${f.table}[${f.column}]`);
      for (const src of v.noFilterFrom ?? []) if (!ids.includes(src)) errors.push(`${p.name}: interaction from unknown visual ${src}`);
      for (const box of [v.box]) if (box.x < 0 || box.y < 0 || box.x + box.w > 1280 || box.y + box.h > 720) errors.push(`${p.name}: visual ${v.id ?? v.type} is off the page`);
    }
  }
  if (errors.length) throw new Error(`Power BI build failed:\n- ${errors.join("\n- ")}`);
}

function write(dir: string, files: Record<string, string>) {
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
  return { tables, measures, model, report, pages: PAGES };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = buildPowerBi();
  const visuals = Object.keys(r.report).filter((k) => k.endsWith("visual.json")).length;
  console.log(`Power BI project written to powerbi/${NAME}.pbip: ${r.tables.length + 2} tables, ${RELATIONSHIPS.length} relationships, ${r.measures.length} measures, ${r.pages.length} pages, ${visuals} visuals.`);
}
