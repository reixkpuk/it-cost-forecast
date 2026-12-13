// Power Query (M) for the IT cost forecast model.
// 1. Create a parameter called BaseUrl (Home > Manage Parameters > New), type Text, value:
//    https://raw.githubusercontent.com/reixkpuk/it-cost-forecast/main/data/
// 2. For each query below: Home > New Source > Blank Query, open Advanced Editor, paste, rename the query.

// ---- Helper: fnLoadCsv (paste as its own blank query and name it fnLoadCsv) ----
(fileName as text, types as list) as table =>
let
    Source = Csv.Document(Web.Contents(BaseUrl & fileName), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
    Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars = true]),
    Typed = Table.TransformColumnTypes(Promoted, types, "en-US")
in
    Typed

// ---- dim_entity ----
fnLoadCsv("dim_entity.csv", {{"entity", type text}, {"name", type text}, {"country", type text}, {"region", type text}, {"currency", type text}})

// ---- dim_account ----
fnLoadCsv("dim_account.csv", {{"account", type text}, {"name", type text}, {"pl_group", type text}, {"forecast_route", type text}, {"capitalizable", type logical}})

// ---- dim_cost_center ----
fnLoadCsv("dim_cost_center.csv", {{"cost_center", type text}, {"entity", type text}, {"it_function_code", type text}, {"it_function", type text}})

// ---- dim_portfolio ----
fnLoadCsv("dim_portfolio.csv", {{"portfolio_id", type text}, {"name", type text}, {"type", type text}, {"owner", type text}, {"igcs_project", type logical}, {"active_from", type text}, {"active_to", type text}, {"available_for_use", type text}, {"allocation_key", type text}, {"note", type text}})

// ---- dim_period ----
fnLoadCsv("dim_period.csv", {{"period", type text}, {"date", type date}, {"year", Int64.Type}, {"quarter", type text}, {"month", Int64.Type}, {"is_actual", type logical}})

// ---- fact_allocated (reconciled actuals by portfolio) ----
fnLoadCsv("fact_allocated.csv", {{"entity", type text}, {"currency", type text}, {"account", type text}, {"cost_center", type text}, {"portfolio_id", type text}, {"period", type text}, {"date", type date}, {"original_lc", type number}, {"allocated_variance_lc", type number}, {"final_lc", type number}, {"final_usd", type number}, {"rule", type text}, {"status", type text}})

// ---- fact_budget ----
fnLoadCsv("fact_budget.csv", {{"entity", type text}, {"account", type text}, {"cost_center", type text}, {"portfolio_id", type text}, {"period", type text}, {"date", type date}, {"amount_usd", type number}})

// ---- fact_gl_source (for the control check) ----
fnLoadCsv("fact_gl_source.csv", {{"entity", type text}, {"currency", type text}, {"account", type text}, {"cost_center", type text}, {"period", type text}, {"date", type date}, {"amount_lc", type number}, {"amount_usd", type number}})

// ---- fact_recon_exceptions ----
fnLoadCsv("fact_recon_exceptions.csv", {{"entity", type text}, {"account", type text}, {"cost_center", type text}, {"period", type text}, {"date", type date}, {"issue", type text}, {"source_lc", type number}, {"portfolio_lc", type number}, {"variance_lc", type number}, {"variance_usd", type number}, {"status", type text}, {"note", type text}})

// ---- control_totals ----
fnLoadCsv("control_totals.csv", {{"entity", type text}, {"period", type text}, {"date", type date}, {"source_usd", type number}, {"allocated_usd", type number}, {"difference_usd", type number}, {"ties", type logical}})
