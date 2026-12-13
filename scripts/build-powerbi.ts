/**
 * Builds the Power BI report as a Power BI Project (PBIP): a TMDL semantic model and a PBIR report, both plain
 * text, that Power BI Desktop opens directly (File > Open > powerbi/ITCostForecast.pbip).
 *
 * Sources of truth, both reviewed: powerbi/queries.pq (tables, columns and types) and powerbi/measures.dax
 * (every measure). This script adds the date table, the relationships and the eight report pages.
 *
 *   npm run build:powerbi
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "powerbi");
const NAME = "ITCostForecast";
const MODEL_DIR = join(OUT, `${NAME}.SemanticModel`);
const REPORT_DIR = join(OUT, `${NAME}.Report`);
const BASE_URL = "https://raw.githubusercontent.com/reixkpuk/it-cost-forecast/main/data/";
const SCHEMA = "https://developer.microsoft.com/json-schemas/fabric";
const V = { visual: "2.4.0", page: "2.0.0", report: "3.0.0" };

// ---------------------------------------------------------------------------------------------
// Semantic model
// ---------------------------------------------------------------------------------------------

type MType = "type text" | "type number" | "type date" | "type logical" | "Int64.Type";
const DATA_TYPE: Record<MType, string> = {
  "type text": "string", "type number": "double", "type date": "dateTime", "type logical": "boolean", "Int64.Type": "int64",
};

interface TableDef {
  name: string;
  file: string;
  columns: { name: string; type: MType }[];
  /** Extra Power Query steps after loading (each gets the previous step as Source). */
  extraM?: string[];
  extraColumns?: { name: string; type: MType }[];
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
}

/** Measures from measures.dax: `Name = expression`, the comment lines above it as the description. */
function readMeasures(): MeasureDef[] {
  const lines = readFileSync(join(OUT, "measures.dax"), "utf8").split(/\r?\n/);
  const out: MeasureDef[] = [];
  let folder = "Actuals and budget";
  let comments: string[] = [];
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
    if (section) { finish(); folder = section[1]!; comments = []; continue; }
    if (line.startsWith("//")) { finish(); comments.push(line.replace(/^\/\/\s?/, "")); continue; }
    if (line.trim() === "") { finish(); comments = []; continue; }
    const name = isStart(line);
    if (name) {
      finish();
      let first = line.slice(line.indexOf(" =") + 2).trim();
      let note = "";
      const c = first.indexOf("//");
      if (c >= 0) { note = first.slice(c + 2).trim(); first = first.slice(0, c).trim(); }
      const sentence = note ? `${note[0]!.toUpperCase()}${note.slice(1)}${/[.!?]$/.test(note) ? "" : "."}` : "";
      const description = [...comments, sentence].filter(Boolean).join(" ");
      current = { name, expression: first ? `${first}\n` : "", description, folder };
      comments = [];
      continue;
    }
    if (current) current.expression += `${line}\n`;
  }
  finish();
  return out;
}

const quote = (n: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);
const indent = (text: string, tabs: number) => text.split("\n").map((l) => (l.trim() ? "\t".repeat(tabs) + l : "")).join("\n");

function formatOf(measure: string): string | undefined {
  if (measure === "Reconciliation Status" || measure === "Data As Of") return undefined;
  if (measure.endsWith("%") || /WAPE|Rate$/.test(measure)) return "0.0%";
  if (measure === "Keys Pending Review" || measure === "Employees (avg)") return "#,0";
  return "\\$#,0";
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
    out.push(`\tcolumn ${quote(c.name)}`);
    out.push(`\t\tdataType: ${DATA_TYPE[c.type]}`);
    // Keys that point to a dimension are hidden: users slice by the dimension, as in a star schema.
    if (unsigned || RELATIONSHIPS.some(([ft, fc]) => ft === t.name && fc === c.name)) out.push("\t\tisHidden");
    if (c.type === "type number") out.push(`\t\tformatString: ${/share|probability|wape|bias/.test(c.name) ? "0.0%" : "#,0.00"}`);
    if (c.type === "type date") out.push("\t\tformatString: yyyy-mm-dd");
    out.push(`\t\tsummarizeBy: ${numeric ? "sum" : "none"}`);
    out.push(`\t\tsourceColumn: ${c.name}`, "");
  }
  const types = `{${t.columns.map((c) => `{"${c.name}", ${c.type}}`).join(", ")}}`;
  const steps = [`Source = fnLoadCsv("${t.file}", ${types})`, ...(t.extraM ?? [])];
  const named = steps.map((s, i) => (i === 0 ? s : `Step${i} = ${s.replace(/\bSource\b/g, i === 1 ? "Source" : `Step${i - 1}`)}`));
  const last = steps.length === 1 ? "Source" : `Step${steps.length - 1}`;
  out.push(`\tpartition ${quote(t.name)} = m`, "\t\tmode: import", "\t\tsource =");
  out.push(indent(["let", ...named.map((s, i) => `    ${s}${i < named.length - 1 ? "," : ""}`), "in", `    ${last}`].join("\n"), 3), "");
  return out.join("\n");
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
    const fmt = formatOf(m.name);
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

function projection(f: Field) {
  return {
    field: fieldExpr(f),
    queryRef: `${f.table}.${f.name}`,
    nativeQueryRef: f.name,
    ...(f.label ? { displayName: f.label } : {}),
  };
}

interface FilterSpec { table: string; column: string; values: (string | number | boolean)[]; locked?: boolean }

function filterContainer(name: string, f: FilterSpec) {
  const value = (v: string | number | boolean) =>
    ({ Literal: { Value: typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "number" ? `${v}L` : String(v) } });
  return {
    name,
    field: { Column: { Expression: { SourceRef: { Entity: f.table } }, Property: f.column } },
    type: "Categorical",
    filter: {
      Version: 2,
      From: [{ Name: "t", Entity: f.table, Type: 0 }],
      Where: [{ Condition: { In: { Expressions: [{ Column: { Expression: { SourceRef: { Source: "t" } }, Property: f.column } }], Values: f.values.map((v) => [value(v)]) } } }],
    },
    howCreated: "User",
    ...(f.locked ? { isLockedInViewMode: true } : {}),
  };
}

interface Box { x: number; y: number; w: number; h: number }

interface VisualSpec {
  type: string;
  box: Box;
  roles?: Record<string, Field[]>;
  title?: string;
  objects?: Record<string, unknown[]>;
  filters?: FilterSpec[];
  /** Explicit sort, so Power BI does not fall back to its default (often by value). */
  sort?: { field: Field; direction: "Ascending" | "Descending" }[];
}

interface PageSpec {
  id: string;
  name: string;
  title: string;
  subtitle: string;
  filters?: FilterSpec[];
  visuals: VisualSpec[];
}

const FOOTNOTE = "Example Inc is an imagined company: all data is generated. Actuals to Nov 2026, forecast of record FC-2026-11 (locked).";

function textbox(box: Box, title: string, subtitle: string): VisualSpec {
  return {
    type: "textbox",
    box,
    objects: {
      general: [{
        properties: {
          paragraphs: [
            ...(title ? [{ textRuns: [{ value: title, textStyle: { fontSize: "18pt", fontWeight: "bold", color: "#191919" } }] }] : []),
            { textRuns: [{ value: subtitle, textStyle: { fontSize: title ? "11pt" : "9pt", color: "#666666" } }] },
          ],
        },
      }],
    },
  };
}

const card = (box: Box, f: Field): VisualSpec => ({ type: "card", box, roles: { Values: [f] } });

/** Four cards in a row under the header. */
function cardRow(fields: Field[], y = 84, h = 100): VisualSpec[] {
  const gap = 16;
  const w = (1232 - gap * (fields.length - 1)) / fields.length;
  return fields.map((f, i) => card({ x: 24 + i * (w + gap), y, w, h }, f));
}

const header = (title: string, subtitle: string) => textbox({ x: 24, y: 8, w: 1232, h: 68 }, title, subtitle);
const footer = () => textbox({ x: 24, y: 690, w: 1232, h: 26 }, "", FOOTNOTE);

const BLUE = "#257de0";
const RED = "#ec4647";
const GRAY = "#8a8a8a";
const color = (hex: string) => ({ solid: { color: lit(hex) } });

const PAGES: PageSpec[] = [
  {
    id: "p01_outlook",
    name: "Full-year outlook",
    title: "Full-year outlook, FY2027",
    subtitle: "Gross IT cost: the forecast of record against budget. Change the year in the Filters pane (2026 = actuals to Nov plus Dec forecast).",
    filters: [{ table: "DimDate", column: "Year", values: [2027] }],
    visuals: [
      ...cardRow([mea("Outlook Gross USD", "Outlook, gross IT cost"), mea("Full Year Budget USD", "Budget"), mea("Outlook vs Budget USD", "Outlook vs budget"), mea("Outlook vs Budget %", "Outlook vs budget %")]),
      {
        type: "lineChart", box: { x: 24, y: 200, w: 740, h: 300 }, title: "Gross IT cost by month: forecast against budget",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Actuals USD", "Actuals"), mea("Forecast Gross USD", "Forecast"), mea("Budget USD", "Budget")] },
      },
      {
        type: "multiRowCard", box: { x: 24, y: 512, w: 740, h: 170 }, title: "Forecast range and IGCS effect",
        roles: { Values: [mea("Forecast Gross P10 USD", "Forecast P10 (forecast months)"), mea("Forecast Gross P90 USD", "Forecast P90 (forecast months)"), mea("EBITDA Effect of IGCS Outlook USD", "IGCS effect on EBITDA"), mea("EBIT Effect of IGCS Outlook USD", "IGCS effect on EBIT")] },
      },
      {
        type: "pivotTable", box: { x: 780, y: 200, w: 476, h: 482 }, title: "By account: where the gap comes from",
        roles: { Rows: [col("dim_account", "pl_group", "P&L group"), col("dim_account", "name", "Account")], Values: [mea("Outlook Gross USD", "Outlook"), mea("Full Year Budget USD", "Budget"), mea("Outlook vs Budget USD", "Gap"), mea("Outlook vs Budget %", "Gap %")] },
      },
    ],
  },
  {
    id: "p02_actuals",
    name: "Actuals vs budget",
    title: "Actuals vs budget, 2026 year to date",
    subtitle: "Reconciled actuals to Nov 2026 against the budget for the same months. Positive variance = overspend.",
    filters: [{ table: "DimDate", column: "Year", values: [2026] }],
    visuals: [
      ...cardRow([mea("Actuals YTD USD", "Actuals YTD"), mea("Budget YTD USD", "Budget YTD"), mea("Variance YTD USD", "Variance YTD"), mea("Variance YTD %", "Variance YTD %")]),
      {
        type: "lineChart", box: { x: 24, y: 200, w: 740, h: 300 }, title: "Actuals and budget by month",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Actuals USD", "Actuals"), mea("Budget USD", "Budget")] },
      },
      {
        type: "slicer", box: { x: 24, y: 512, w: 360, h: 170 }, title: "Region",
        roles: { Values: [col("dim_entity", "region", "Region")] },
      },
      {
        type: "slicer", box: { x: 400, y: 512, w: 364, h: 170 }, title: "Portfolio type",
        roles: { Values: [col("dim_portfolio", "type", "Portfolio type")] },
      },
      {
        type: "pivotTable", box: { x: 780, y: 200, w: 476, h: 482 }, title: "By IT function and P&L group",
        roles: { Rows: [col("dim_cost_center", "it_function", "IT function"), col("dim_account", "pl_group", "P&L group")], Values: [mea("Actuals USD", "Actuals"), mea("Budget to Date USD", "Budget"), mea("Variance USD", "Variance"), mea("Variance %", "Variance %")] },
      },
    ],
  },
  {
    id: "p03_reconciliation",
    name: "Reconciliation",
    title: "Can we trust these numbers?",
    subtitle: "The portfolio GL reconciled to the source GL every month, by entity. Unallocated cost and the keys waiting for FP&A review.",
    visuals: [
      ...cardRow([mea("Reconciliation Status", "Control check"), mea("Unallocated USD", "Unallocated"), mea("Unallocated %", "Unallocated %"), mea("Keys Pending Review", "Keys pending review")]),
      {
        type: "pivotTable", box: { x: 24, y: 200, w: 600, h: 482 }, title: "Control totals by entity: source GL against allocated actuals",
        roles: { Rows: [col("dim_entity", "name", "Entity")], Values: [mea("Source GL USD", "Source GL"), mea("Actuals USD", "Allocated actuals"), mea("Control Difference USD", "Difference")] },
      },
      {
        type: "tableEx", box: { x: 640, y: 200, w: 616, h: 482 }, title: "Reconciliation exceptions",
        roles: { Values: [col("fact_recon_exceptions", "entity", "Entity"), col("fact_recon_exceptions", "period", "Month"), col("fact_recon_exceptions", "issue", "Issue"), col("fact_recon_exceptions", "status", "Status"), col("fact_recon_exceptions", "variance_usd", "Variance USD"), col("fact_recon_exceptions", "note", "Note")] },
      },
    ],
  },
  {
    id: "p04_igcs",
    name: "IGCS capitalization",
    title: "Capitalized software (IGCS, IAS 38)",
    subtitle: "Development cost capitalized from time tracking, its effect on EBITDA, and the amortization that follows. Cards: actual 2026.",
    visuals: [
      ...cardRow([mea("Capitalized USD", "Capitalized, 2026"), mea("IGCS Amortization USD", "Amortization, 2026"), mea("IGCS Impairment USD", "Impairment (IAS 36), 2026"), mea("EBIT Effect of IGCS USD", "Net effect on EBIT, 2026"), mea("Capitalization Rate", "Share of IT cost capitalized")])
        .map((v) => ({ ...v, filters: [{ table: "DimDate", column: "Year", values: [2026] }] })),
      {
        type: "clusteredColumnChart", box: { x: 24, y: 200, w: 740, h: 482 }, title: "Capitalized and amortized by month (actuals)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Capitalized USD", "Capitalized"), mea("IGCS Amortization USD", "Amortization")] },
      },
      {
        type: "clusteredColumnChart", box: { x: 780, y: 200, w: 476, h: 230 }, title: "Amortization outlook by year (plan from Dec 2026)",
        roles: { Category: [col("DimDate", "Year", "Year")], Y: [mea("Amortization Outlook USD", "Amortization outlook")] },
      },
      {
        type: "tableEx", box: { x: 780, y: 446, w: 476, h: 236 }, title: "IGCS assets",
        roles: { Values: [col("dim_asset", "portfolio_id", "Project"), col("dim_asset", "available_for_use", "Go-live"), col("dim_asset", "useful_life_months", "Life (months)"), col("dim_asset", "status", "Status")] },
        filters: [{ table: "dim_asset", column: "asset_type", values: ["IGCS"] }],
      },
    ],
  },
  {
    id: "p05_showback",
    name: "Showback",
    title: "Who consumes IT? Showback, 2026",
    subtitle: "IT P&L cost charged back to the business units by each portfolio's allocation key (users, headcount, tickets, revenue).",
    filters: [{ table: "DimDate", column: "Year", values: [2026] }],
    visuals: [
      ...cardRow([mea("Showback USD", "IT cost shown back"), mea("Employees (avg)", "Employees, average"), mea("IT Cost per Employee (annualized)", "IT cost per employee, annualized")]),
      {
        type: "clusteredBarChart", box: { x: 24, y: 200, w: 600, h: 482 }, title: "IT cost by business unit",
        roles: { Category: [col("dim_business_unit", "name", "Business unit")], Y: [mea("Showback USD", "IT cost")] },
        sort: [{ field: mea("Showback USD"), direction: "Descending" }],
      },
      {
        type: "pivotTable", box: { x: 640, y: 200, w: 616, h: 482 }, title: "By business unit and portfolio type (run, change, product)",
        roles: { Rows: [col("dim_business_unit", "name", "Business unit")], Columns: [col("dim_portfolio", "type", "Portfolio type")], Values: [mea("Showback USD", "IT cost")] },
      },
    ],
  },
  {
    id: "p06_accuracy",
    name: "Forecast accuracy",
    title: "How far can we trust the forecast?",
    subtitle: "The whole forecast re-run at 12 past cutoffs (backtest), the statistical methods compared, and locked versions against the actuals booked since.",
    visuals: [
      ...cardRow([mea("Backtest WAPE", "Backtest error of record (WAPE)"), mea("Version WAPE", "Locked version error (WAPE)"), mea("Version Error %", "Locked version bias")], 84, 100),
      {
        type: "slicer", box: { x: 24, y: 200, w: 300, h: 100 }, title: "Locked version",
        roles: { Values: [col("dim_forecast_version", "version", "Version")] },
        objects: {
          data: [{ properties: { mode: lit("Dropdown") } }],
          selection: [{ properties: { strictSingleSelect: lit(true) } }],
          general: [{ properties: { filter: { filter: selectionFilter("dim_forecast_version", "version", "FC-2026-06") } } }],
        },
      },
      {
        type: "lineChart", box: { x: 24, y: 312, w: 600, h: 370 }, title: "Locked version against actuals (constant currency)",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Version Actual USD", "Actual"), mea("Version Forecast Gross USD", "Forecast at lock")] },
      },
      {
        type: "tableEx", box: { x: 640, y: 200, w: 616, h: 482 }, title: "Statistical methods compared (backtest, 24 months of history)",
        roles: { Values: [col("dim_account", "name", "Account"), col("fact_forecast_accuracy", "method", "Method"), mea("Method Backtest WAPE", "WAPE"), col("fact_forecast_accuracy", "rank", "Rank"), col("fact_forecast_accuracy", "is_selected", "Chosen")] },
        filters: [{ table: "fact_forecast_accuracy", column: "basis", values: ["comparison"] }],
      },
    ],
  },
  {
    id: "p07_scenarios",
    name: "Scenarios",
    title: "Which levers close the gap? Scenarios, FY2027",
    subtitle: "Each scenario is the forecast of record plus named drivers. The bridge measures each driver on its own. Positive effect = profit up.",
    // Both filters are locked: the cards read DimDate, the bridge reads its own year, and they must not part.
    filters: [{ table: "DimDate", column: "Year", values: [2027], locked: true }, { table: "fact_scenario_bridge", column: "year", values: [2027], locked: true }],
    visuals: [
      {
        type: "slicer", box: { x: 24, y: 84, w: 240, h: 100 }, title: "Scenario",
        roles: { Values: [col("dim_scenario", "name", "Scenario")] },
        objects: {
          data: [{ properties: { mode: lit("Dropdown") } }],
          selection: [{ properties: { strictSingleSelect: lit(true) } }],
          general: [{ properties: { filter: { filter: selectionFilter("dim_scenario", "name", "Downside") } } }],
        },
      },
      card({ x: 280, y: 84, w: 232, h: 100 }, mea("Scenario IT Cost in EBITDA USD", "IT cost in EBITDA")),
      card({ x: 528, y: 84, w: 232, h: 100 }, mea("Scenario EBITDA Effect Total USD", "EBITDA effect vs Base")),
      card({ x: 776, y: 84, w: 232, h: 100 }, mea("Scenario EBIT Effect Total USD", "EBIT effect vs Base")),
      card({ x: 1024, y: 84, w: 232, h: 100 }, mea("Scenario Gross vs Budget USD", "Gross IT cost vs budget")),
      {
        type: "waterfallChart", box: { x: 24, y: 200, w: 600, h: 330 }, title: "EBITDA bridge from the Base, by driver",
        roles: { Category: [col("fact_scenario_bridge", "step_label", "Driver")], Y: [mea("Scenario EBITDA Effect USD", "EBITDA effect")] },
        sort: [{ field: col("fact_scenario_bridge", "step_label"), direction: "Ascending" }],
        objects: { sentimentColors: [{ properties: { increaseFill: color(BLUE), decreaseFill: color(RED), totalFill: color(GRAY) } }] },
      },
      {
        type: "lineChart", box: { x: 640, y: 200, w: 616, h: 330 }, title: "IT cost in EBITDA by month: scenario against the Base",
        roles: { Category: [col("DimDate", "Month Start", "Month")], Y: [mea("Base IT Cost in EBITDA USD", "Base"), mea("Scenario IT Cost in EBITDA USD", "Scenario")] },
      },
      {
        type: "tableEx", box: { x: 24, y: 546, w: 1232, h: 136 }, title: "What the selected scenario assumes",
        roles: { Values: [col("dim_scenario", "name", "Scenario"), col("dim_scenario", "description", "Description"), col("dim_scenario", "drivers", "Drivers")] },
      },
    ],
  },
  {
    id: "p08_risks",
    name: "Risks and opportunities",
    title: "What is not in the forecast yet? FY2027",
    subtitle: "FP&A's register of open risks and opportunities, and IT cost in EBITDA as a range around the forecast of record: expected (weighted by probability), best case and worst case.",
    filters: [{ table: "DimDate", column: "Year", values: [2027], locked: true }],
    visuals: [
      ...cardRow([mea("Base IT Cost in EBITDA USD", "Forecast of record: IT cost in EBITDA"), mea("Outlook Expected USD", "Expected: weighted by probability"), mea("Outlook Best Case USD", "Best case: every opportunity, no risk"), mea("Outlook Worst Case USD", "Worst case: every risk, no opportunity")]),
      {
        type: "clusteredBarChart", box: { x: 24, y: 200, w: 520, h: 482 }, title: "Expected cost effect by item (risk +, opportunity -)",
        roles: { Category: [col("log_risks_opportunities", "title", "Item")], Y: [mea("Net Expected R&O USD", "Expected effect")] },
        sort: [{ field: mea("Net Expected R&O USD"), direction: "Descending" }],
      },
      {
        type: "tableEx", box: { x: 560, y: 200, w: 696, h: 482 }, title: "The register",
        roles: { Values: [col("log_risks_opportunities", "item_id", "ID"), col("log_risks_opportunities", "type", "Type"), col("log_risks_opportunities", "title", "Item"), col("log_risks_opportunities", "owner", "Owner"), mea("R&O Amount USD", "If it happens (cost +)"), col("log_risks_opportunities", "probability", "Probability"), mea("Net Expected R&O USD", "Expected (cost +)")] },
      },
    ],
  },
];

function selectionFilter(table: string, column: string, value: string) {
  return {
    Version: 2,
    From: [{ Name: "t", Entity: table, Type: 0 }],
    Where: [{ Condition: { In: { Expressions: [{ Column: { Expression: { SourceRef: { Source: "t" } }, Property: column } }], Values: [[{ Literal: { Value: `'${value.replace(/'/g, "''")}'` } }]] } } }],
  };
}

function visualJson(pageId: string, i: number, v: VisualSpec) {
  const name = `${pageId}_v${String(i + 1).padStart(2, "0")}`;
  const queryState = v.roles
    ? Object.fromEntries(Object.entries(v.roles).map(([role, fields]) => [role, { projections: fields.map(projection) }]))
    : undefined;
  const sortDefinition = v.sort
    ? { sort: v.sort.map((s) => ({ field: fieldExpr(s.field), direction: s.direction })), isDefaultSort: false }
    : undefined;
  const containerObjects = v.title
    ? { title: [{ properties: { show: lit(true), text: lit(v.title) } }] }
    : v.type === "card" || v.type === "textbox" ? undefined : { title: [{ properties: { show: lit(false) } }] };
  return {
    name,
    json: {
      $schema: `${SCHEMA}/item/report/definition/visualContainer/${V.visual}/schema.json`,
      name,
      position: { x: v.box.x, y: v.box.y, z: i * 1000, width: v.box.w, height: v.box.h, tabOrder: i * 1000 },
      visual: {
        visualType: v.type,
        ...(queryState ? { query: { queryState, ...(sortDefinition ? { sortDefinition } : {}) } } : {}),
        ...(v.objects ? { objects: v.objects } : {}),
        ...(containerObjects ? { visualContainerObjects: containerObjects } : {}),
        drillFilterOtherVisuals: true,
      },
      ...(v.filters ? { filterConfig: { filters: v.filters.map((f, k) => filterContainer(`${name}_f${k + 1}`, f)) } } : {}),
    },
  };
}

const THEME = {
  name: "Example Inc",
  // Slots 2 and 3 are a step darker than the web palette, so lines clear 3:1 on white (checked with the dataviz validator).
  dataColors: ["#257de0", "#d2561a", "#008f74", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  background: "#ffffff",
  foreground: "#191919",
  tableAccent: "#257de0",
  good: "#0aac23",
  neutral: "#fbb315",
  bad: "#dc3c3d",
  maximum: "#1757ac",
  center: "#efefef",
  minimum: "#ec4647",
  textClasses: {
    callout: { fontFace: "Segoe UI Semibold", color: "#191919" },
    title: { fontFace: "Segoe UI Semibold", color: "#191919", fontSize: 12 },
    header: { fontFace: "Segoe UI Semibold", color: "#191919" },
    label: { fontFace: "Segoe UI", color: "#666666" },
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
  files["StaticResources/RegisteredResources/ExampleIncTheme.json"] = json(THEME);
  files["definition/version.json"] = json({ $schema: `${SCHEMA}/item/report/definition/versionMetadata/1.0.0/schema.json`, version: "2.0.0" });
  files["definition/report.json"] = json({
    $schema: `${SCHEMA}/item/report/definition/report/${V.report}/schema.json`,
    themeCollection: { customTheme: { name: "ExampleIncTheme.json", reportVersionAtImport: { visual: V.visual, report: V.report, page: V.page }, type: "RegisteredResources" } },
    resourcePackages: [{ name: "RegisteredResources", type: "RegisteredResources", items: [{ name: "ExampleIncTheme.json", path: "ExampleIncTheme.json", type: "CustomTheme" }] }],
  });
  files["definition/pages/pages.json"] = json({
    $schema: `${SCHEMA}/item/report/definition/pagesMetadata/1.0.0/schema.json`,
    pageOrder: PAGES.map((p) => p.id),
    activePageName: PAGES[0]!.id,
  });
  for (const p of PAGES) {
    files[`definition/pages/${p.id}/page.json`] = json({
      $schema: `${SCHEMA}/item/report/definition/page/${V.page}/schema.json`,
      name: p.id,
      displayName: p.name,
      displayOption: "FitToPage",
      height: 720,
      width: 1280,
      ...(p.filters ? { filterConfig: { filters: p.filters.map((f, k) => filterContainer(`${p.id}_f${k + 1}`, f)) } } : {}),
    });
    const visuals = [header(p.title, p.subtitle), ...p.visuals, footer()];
    visuals.forEach((v, i) => {
      const { name, json: body } = visualJson(p.id, i, v);
      files[`definition/pages/${p.id}/visuals/${name}/visual.json`] = json(body);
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
  for (const t of tables) {
    const header = readFileSync(join(ROOT, "data", t.file), "utf8").split(/\r?\n/, 1)[0]!.split(",");
    for (const c of t.columns) if (!header.includes(c.name)) errors.push(`${t.name}: column ${c.name} is not in data/${t.file}`);
  }
  const columns = new Map<string, Set<string>>(tables.map((t) => [t.name, new Set([...t.columns, ...(t.extraColumns ?? [])].map((c) => c.name))]));
  columns.set("DimDate", new Set(["Date", "Year", "Quarter", "Month No", "Month", "Month Start", "Period", "IsActual"]));
  const measureNames = new Set(measures.map((m) => m.name));
  const seen = new Set<string>();
  for (const m of measures) {
    if (seen.has(m.name)) errors.push(`measure ${m.name} is defined twice`);
    seen.add(m.name);
    for (const ref of m.expression.matchAll(/(?<![\w'])\[([^\]]+)\]/g)) if (!measureNames.has(ref[1]!)) errors.push(`measure ${m.name} uses unknown measure [${ref[1]}]`);
    for (const ref of m.expression.matchAll(/\b(\w+)\[([^\]]+)\]/g)) if (!columns.get(ref[1]!)?.has(ref[2]!)) errors.push(`measure ${m.name} uses unknown column ${ref[1]}[${ref[2]}]`);
  }
  for (const [ft, fc, tt, tc] of RELATIONSHIPS) {
    if (!columns.get(ft)?.has(fc)) errors.push(`relationship from unknown column ${ft}[${fc}]`);
    if (!columns.get(tt)?.has(tc)) errors.push(`relationship to unknown column ${tt}[${tc}]`);
  }
  for (const p of PAGES) {
    for (const v of p.visuals) {
      for (const f of [...Object.values(v.roles ?? {}).flat(), ...(v.sort ?? []).map((x) => x.field)]) {
        if (f.kind === "measure" && !measureNames.has(f.name)) errors.push(`${p.name}: unknown measure ${f.name}`);
        if (f.kind === "column" && !columns.get(f.table)?.has(f.name)) errors.push(`${p.name}: unknown column ${f.table}[${f.name}]`);
      }
      for (const f of [...(v.filters ?? []), ...(p.filters ?? [])]) if (!columns.get(f.table)?.has(f.column)) errors.push(`${p.name}: filter on unknown column ${f.table}[${f.column}]`);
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
  const tables = readQueries();
  const bridge = tables.find((t) => t.name === "fact_scenario_bridge");
  if (bridge) {
    // Waterfall axis: "1. Cloud usage ..." sorts the drivers in the order they were applied.
    bridge.extraM = ['Table.AddColumn(Source, "step_label", each Text.From([step]) & ". " & [label], type text)'];
    bridge.extraColumns = [{ name: "step_label", type: "type text" }];
  }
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = buildPowerBi();
  const visuals = Object.keys(r.report).filter((k) => k.endsWith("visual.json")).length;
  console.log(`Power BI project written to powerbi/${NAME}.pbip: ${r.tables.length + 2} tables, ${RELATIONSHIPS.length} relationships, ${r.measures.length} measures, ${r.pages.length} pages, ${visuals} visuals.`);
}
