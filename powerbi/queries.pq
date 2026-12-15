// Power Query (M) for the IT cost forecast model: one query per table, with its column types.
// scripts/build-powerbi.ts reads the "// ---- table ----" blocks below and writes them into the semantic model
// (powerbi/ITCostForecast.SemanticModel). The generator also adds the selection tables (compare_version, message_line,
// walk_step, gap_step, mix_basis, month_pick), the forecast at budget rates (a calculated column) and the date table.
// Every query reads one CSV, so Power BI never asks for privacy levels. BaseUrl points to the data/ folder:
//    https://raw.githubusercontent.com/reixkpuk/it-cost-forecast/main/data/

// ---- Helper: fnLoadCsv (the generator writes this function into the model) ----
(fileName as text, types as list) as table =>
let
    Source = Csv.Document(Web.Contents(BaseUrl, [RelativePath = fileName]), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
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

// ======== Phase 2 ========

// ---- dim_asset ----
fnLoadCsv("dim_asset.csv", {{"asset_id", type text}, {"asset_type", type text}, {"entity", type text}, {"currency", type text}, {"portfolio_id", type text}, {"project_id", type text}, {"cost_center", type text}, {"dev_start", type text}, {"available_for_use", type text}, {"useful_life_months", Int64.Type}, {"status", type text}})

// ---- dim_business_unit ----
fnLoadCsv("dim_business_unit.csv", {{"business_unit", type text}, {"name", type text}})

// ---- fact_capitalization ----
fnLoadCsv("fact_capitalization.csv", {{"entity", type text}, {"currency", type text}, {"portfolio_id", type text}, {"asset_id", type text}, {"account", type text}, {"cost_center", type text}, {"period", type text}, {"date", type date}, {"cost_lc", type number}, {"capitalized_share", type number}, {"capitalized_lc", type number}, {"capitalized_usd", type number}, {"is_actual", type logical}})

// ---- fact_asset_rollforward ----
fnLoadCsv("fact_asset_rollforward.csv", {{"asset_id", type text}, {"period", type text}, {"date", type date}, {"opening_lc", type number}, {"additions_lc", type number}, {"amortization_lc", type number}, {"impairment_lc", type number}, {"closing_lc", type number}, {"opening_usd", type number}, {"additions_usd", type number}, {"amortization_usd", type number}, {"impairment_usd", type number}, {"fx_difference_usd", type number}, {"closing_usd", type number}, {"is_actual", type logical}})

// ---- fact_pl_postings (capitalization credit 6900, IGCS amortization 6810, impairment 6820) ----
fnLoadCsv("fact_pl_postings.csv", {{"entity", type text}, {"currency", type text}, {"account", type text}, {"cost_center", type text}, {"portfolio_id", type text}, {"period", type text}, {"date", type date}, {"amount_lc", type number}, {"amount_usd", type number}, {"is_actual", type logical}})

// ---- fact_showback ----
fnLoadCsv("fact_showback.csv", {{"portfolio_id", type text}, {"business_unit", type text}, {"period", type text}, {"date", type date}, {"allocation_key", type text}, {"key_share", type number}, {"amount_usd", type number}})

// ---- fact_division_share ----
fnLoadCsv("fact_division_share.csv", {{"portfolio_id", type text}, {"business_unit", type text}, {"period", type text}, {"date", type date}, {"allocation_key", type text}, {"share", type number}, {"is_actual", type logical}})

// ---- fact_allocation_keys ----
fnLoadCsv("fact_allocation_keys.csv", {{"business_unit", type text}, {"allocation_key", type text}, {"period", type text}, {"date", type date}, {"value", type number}})

// ======== Milestone 1: forecast ========

// ---- dim_forecast_version ----
fnLoadCsv("dim_forecast_version.csv", {{"version", type text}, {"cutoff", type text}, {"date", type date}, {"status", type text}, {"locked_by", type text}, {"is_version_of_record", type logical}, {"lines", Int64.Type}, {"sha256", type text}})

// ---- fact_fx_rates (LC per USD by month: average, closing and budget rate; the forecast at budget rates splits out FX) ----
fnLoadCsv("fact_fx_rates.csv", {{"currency", type text}, {"period", type text}, {"date", type date}, {"average_rate", type number}, {"closing_rate", type number}, {"budget_rate", type number}, {"is_actual", type logical}})

// ---- fact_forecast (all locked versions; Base scenario) ----
fnLoadCsv("fact_forecast.csv", {{"version", type text}, {"scenario", type text}, {"entity", type text}, {"currency", type text}, {"account", type text}, {"cost_center", type text}, {"portfolio_id", type text}, {"period", type text}, {"date", type date}, {"method", type text}, {"amount_lc", type number}, {"amount_usd", type number}})

// ---- fact_forecast_methods (forecast of record next to the statistical alternatives, P10-P90 band, latest version) ----
fnLoadCsv("fact_forecast_methods.csv", {{"version", type text}, {"entity", type text}, {"account", type text}, {"method", type text}, {"period", type text}, {"date", type date}, {"amount_usd", type number}, {"p10_usd", type number}, {"p90_usd", type number}, {"is_selected", type logical}, {"band_source", type text}})

// ---- fact_forecast_accuracy (backtest: basis "record" = whole forecast pipeline, "comparison" = statistical methods) ----
fnLoadCsv("fact_forecast_accuracy.csv", {{"account", type text}, {"method", type text}, {"basis", type text}, {"wape", type number}, {"bias", type number}, {"points", Int64.Type}, {"abs_error_usd", type number}, {"actual_usd", type number}, {"rank", Int64.Type}, {"is_selected", type logical}})

// ---- fact_forecast_band (P10-P90 of the total gross forecast of record, by month) ----
fnLoadCsv("fact_forecast_band.csv", {{"version", type text}, {"period", type text}, {"date", type date}, {"horizon", Int64.Type}, {"forecast_gross_usd", type number}, {"p10_usd", type number}, {"p90_usd", type number}, {"backtest_points", Int64.Type}, {"band_extended", type logical}})

// ---- fact_version_accuracy (locked versions vs the actuals booked since, constant currency) ----
fnLoadCsv("fact_version_accuracy.csv", {{"version", type text}, {"cutoff", type text}, {"entity", type text}, {"account", type text}, {"period", type text}, {"date", type date}, {"horizon", Int64.Type}, {"forecast_lc", type number}, {"actual_lc", type number}, {"forecast_usd", type number}, {"actual_usd", type number}})

// ======== Milestone 2: scenarios and risks and opportunities ========

// ---- dim_scenario ----
fnLoadCsv("dim_scenario.csv", {{"scenario", type text}, {"name", type text}, {"description", type text}, {"drivers", type text}, {"sort_order", Int64.Type}})

// ---- fact_scenario (version of record under each scenario) ----
fnLoadCsv("fact_scenario.csv", {{"scenario", type text}, {"version", type text}, {"entity", type text}, {"currency", type text}, {"account", type text}, {"cost_center", type text}, {"portfolio_id", type text}, {"period", type text}, {"date", type date}, {"amount_lc", type number}, {"amount_usd", type number}})

// ---- fact_scenario_bridge (effect of each driver on EBITDA and EBIT, by year) ----
fnLoadCsv("fact_scenario_bridge.csv", {{"scenario", type text}, {"step", Int64.Type}, {"label", type text}, {"year", Int64.Type}, {"ebitda_effect_usd", type number}, {"ebit_effect_usd", type number}})

// ---- log_risks_opportunities (the register) ----
fnLoadCsv("log_risks_opportunities.csv", {{"item_id", type text}, {"type", type text}, {"title", type text}, {"it_function", type text}, {"entity", type text}, {"period_from", type text}, {"period_to", type text}, {"date", type date}, {"amount_usd", type number}, {"probability", type number}, {"expected_value_usd", type number}, {"owner", type text}, {"status", type text}, {"note", type text}})

// ---- fact_risk_opportunity_months (each open item spread over its months) ----
fnLoadCsv("fact_risk_opportunity_months.csv", {{"item_id", type text}, {"type", type text}, {"it_function", type text}, {"entity", type text}, {"period", type text}, {"date", type date}, {"amount_usd", type number}, {"expected_usd", type number}})
