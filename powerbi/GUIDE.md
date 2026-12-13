# Power BI starter report (phase 1)

This guide builds the first version of the report in **Power BI Desktop** (free, Windows). It takes about an hour, and no Power BI Pro licence or work account is needed. The report reads the CSV files in this repository's `data/` folder, so after a refresh it always shows the latest data.

## What you will build

| Page | Shows | Management question it answers |
| --- | --- | --- |
| Actuals vs Budget | YTD actuals, YTD budget, variance %, the monthly trend and a matrix by IT function | Where are we over or under budget? |
| Reconciliation | Whether the data ties to the source GL, Unallocated cost and the keys waiting for FP&A review | Can we trust these numbers? |
| IGCS capitalization (phase 2) | Capitalized cost, EBITDA effect, amortization outlook, net book value roll-forward | What is IGCS doing to EBITDA now, and what amortization is coming? |
| Showback (phase 2) | IT cost by consuming business unit, IT cost per employee | Who consumes IT, and what does it cost per employee? |
| Full-year outlook | Actuals plus forecast vs budget, by account | Will we land on budget this year and next, and where not? |
| Forecast workbench and accuracy | Methods side by side with a P10–P90 band, backtest ranking, accuracy of locked versions | How far can we trust the forecast? |
| Scenarios (milestone 2) | Upside, Downside and Savings levers against the base, with an EBITDA bridge by driver | Which levers close the gap to budget, and what if things go wrong? |
| Risks and opportunities (milestone 2) | The register, and the outlook as expected, worst and best case | What is not in the forecast yet, and how big could it be? |

## 1. Install and open

1. Install **Power BI Desktop** from the Microsoft Store.
2. Open it and choose **Blank report**. Save it as `powerbi/it-cost-forecast.pbix` in your copy of the repository.

## 2. Load the data

1. **Home > Transform data** opens Power Query.
2. **Home > Manage Parameters > New Parameter**: name `BaseUrl`, type **Text**, value
   `https://raw.githubusercontent.com/reixkpuk/it-cost-forecast/main/data/`
3. **Home > New Source > Blank Query**, then **Advanced Editor**. Paste the `fnLoadCsv` function from `queries.pq` and rename the query to `fnLoadCsv`.
4. For each table in `queries.pq` (dim_entity, dim_account, dim_cost_center, dim_portfolio, dim_period, fact_allocated, fact_budget, fact_gl_source, fact_recon_exceptions, control_totals): create a blank query, paste its one line, and rename the query to the table name.
5. If Power BI asks how to connect to GitHub, choose **Anonymous**. Then **Close & Apply**.

> The repository must be **public** for the anonymous connection to work.

## 3. Build the model

1. **Modeling > New table**: paste the `DimDate` table from `measures.dax`. Then **Table tools > Mark as date table** and pick the `Date` column.
2. In **Model view**, drag these relationships (many-to-one, single direction):

| From (many) | To (one) |
| --- | --- |
| fact_allocated[date], fact_budget[date], fact_gl_source[date], fact_recon_exceptions[date], control_totals[date] | DimDate[Date] |
| fact_allocated[entity], fact_budget[entity], fact_gl_source[entity], control_totals[entity] | dim_entity[entity] |
| fact_allocated[account], fact_budget[account], fact_gl_source[account] | dim_account[account] |
| fact_allocated[cost_center], fact_budget[cost_center], fact_gl_source[cost_center] | dim_cost_center[cost_center] |
| fact_allocated[portfolio_id], fact_budget[portfolio_id] | dim_portfolio[portfolio_id] |

3. Hide the key columns on the fact tables (right-click > Hide in report view), so users slice by the dimension tables only.
4. **Home > Enter data**: create an empty table called `_Measures`. Add every measure from `measures.dax` to it (**Modeling > New measure**, one at a time). Format the USD measures as currency with no decimals, and the % measures as percentage.

## 4. Build the pages

**Page 1: Actuals vs Budget**
- Three cards: `Actuals YTD USD`, `Budget YTD USD`, `Variance %`. A text card with `Data As Of`.
- Line chart: X = `DimDate[Date]` (month), Y = `Actuals USD` and `Budget to Date USD`.
- Matrix: rows = `dim_cost_center[it_function]`, then `dim_account[pl_group]`. Values = `Actuals USD`, `Budget to Date USD`, `Variance USD`, `Variance %`. Add conditional formatting on `Variance %` (red above 5%).
- Slicers: `DimDate[Year]`, `dim_entity[region]`, `dim_portfolio[type]`.

**Page 2: Reconciliation**
- Card: `Reconciliation Status`. Cards: `Unallocated USD`, `Keys Pending Review`.
- Clustered bar: `Unallocated USD` by `dim_entity[name]`.
- Table from `fact_recon_exceptions`: entity, account, cost_center, period, issue, variance_usd, note. Filter it to status = pending_review and sort by variance_usd.

## 5. Check the numbers

Compare the report with `data/control_totals.csv`: for any month and entity, `Source GL USD` and `Actuals USD` must be equal, and `Reconciliation Status` must say "Ties to source GL". If they differ, a relationship or a filter is wrong.

## 6. Phase 2 pages: IGCS and showback

**Load** the phase 2 queries at the end of `queries.pq` (dim_asset, dim_business_unit, fact_capitalization, fact_asset_rollforward, fact_pl_postings, fact_showback, fact_allocation_keys) the same way, and add the phase 2 measures from `measures.dax`.

**Relationships** (many-to-one, single direction):

| From (many) | To (one) |
| --- | --- |
| fact_capitalization[date], fact_asset_rollforward[date], fact_pl_postings[date], fact_showback[date], fact_allocation_keys[date] | DimDate[Date] |
| fact_capitalization[asset_id], fact_asset_rollforward[asset_id] | dim_asset[asset_id] |
| fact_capitalization[portfolio_id], fact_pl_postings[portfolio_id], fact_showback[portfolio_id] | dim_portfolio[portfolio_id] |
| fact_capitalization[entity], fact_pl_postings[entity] | dim_entity[entity] |
| fact_capitalization[account], fact_pl_postings[account] | dim_account[account] |
| fact_showback[business_unit], fact_allocation_keys[business_unit] | dim_business_unit[business_unit] |

**Page 3: IGCS capitalization**
- Cards: `Capitalized USD` (YTD via the Year slicer), `EBITDA Effect of IGCS USD`, `Capitalization Rate`, `Net Book Value USD`. These are actuals only; `Planned Capitalization USD` shows the plan of the forecast of record.
- Clustered column chart: X = `DimDate[Date]`, Y = `Capitalized USD` and `IGCS Amortization USD`. It shows the crossover in 2026, when amortization overtakes new capitalization.
- Column chart: `Amortization Outlook USD` by `DimDate[Year]` for 2026 to 2029. This is the cost management will carry in future years.
- Matrix: rows = `dim_asset[portfolio_id]`, `dim_asset[status]`; values = opening, additions, amortization, impairment, FX difference, closing (sums of the roll-forward columns, filtered to one month).

**Page 4: Showback**
- Bar chart: `Showback USD` by `dim_business_unit[name]`.
- Matrix: rows = `dim_business_unit[name]`, columns = `dim_portfolio[type]`, values = `Showback USD`.
- Card: `IT Cost per Employee (annualized)`, with a slicer on `DimDate[Year]`.

## 7. Forecast pages (milestone 1)

**Load** the forecast queries at the end of `queries.pq` (dim_forecast_version, fact_forecast, fact_forecast_methods, fact_forecast_accuracy, fact_forecast_band, fact_version_accuracy) and add the forecast measures.

**Relationships** (many-to-one, single direction):

| From (many) | To (one) |
| --- | --- |
| fact_forecast[date], fact_forecast_methods[date], fact_forecast_band[date], fact_version_accuracy[date] | DimDate[Date] |
| fact_forecast[version], fact_version_accuracy[version] | dim_forecast_version[version] |
| fact_forecast[entity], fact_forecast_methods[entity], fact_version_accuracy[entity] | dim_entity[entity] |
| fact_forecast[account], fact_forecast_methods[account], fact_forecast_accuracy[account], fact_version_accuracy[account] | dim_account[account] |
| fact_forecast[cost_center] | dim_cost_center[cost_center] |
| fact_forecast[portfolio_id] | dim_portfolio[portfolio_id] |

**Page 5: Full-year outlook** (the CFO's first page)
- Cards for the selected year: `Outlook Gross USD`, `Full Year Budget USD`, `Outlook vs Budget USD`, `Outlook vs Budget %`.
- Combo chart by month: columns = `Actuals USD` and `Forecast Gross USD` (stacked, so the line between actual and forecast is visible), line = `Budget USD`. Add `Forecast Gross P10 USD` and `Forecast Gross P90 USD` as error bars on the forecast columns: the range the backtest says the month will land in, 8 times out of 10.
- Card row "IGCS this year": `EBITDA Effect of IGCS Outlook USD` and `EBIT Effect of IGCS Outlook USD` (actual months plus the plan of the forecast of record).
- Matrix: rows = `dim_account[pl_group]`, `dim_account[name]`; values = `Outlook Gross USD`, `Full Year Budget USD`, `Outlook vs Budget %`. Use conditional formatting to show cloud hosting as the main overrun.
- Slicer: `DimDate[Year]` (2026, 2027).

**Page 6: Forecast workbench and accuracy**
- Slicers: `dim_account[name]`, `dim_entity[name]`.
- Line chart: X = `DimDate[Date]`, Y = `Method Forecast USD`, Legend = `fact_forecast_methods[method]`. Turn on **error bars** (Analytics pane) with `Method P10 USD` as lower bound and `Method P90 USD` as upper bound for the selected method.
- Card: `Backtest WAPE` (the forecast of record, every route, re-run at 12 past cutoffs).
- Table from `fact_forecast_accuracy` filtered to basis = comparison: method, `Method Backtest WAPE`, bias, rank, is_selected. It shows FP&A's choice next to the statistical alternatives.
- Line chart "How good were our forecasts?": X = `DimDate[Date]` (Jul to Nov 2026), Y = `Version Actual USD` and `Version Forecast Gross USD`, with a slicer on `dim_forecast_version[version]`. Cards: `Version Error %` and `Version WAPE`. Both sides use the version's cutoff rate, so FX moves after the cutoff do not count as forecast error.

## 8. Scenarios and risks (milestone 2)

**Load** the milestone 2 queries at the end of `queries.pq` (dim_scenario, fact_scenario, fact_scenario_bridge, log_risks_opportunities, fact_risk_opportunity_months) and add the milestone 2 measures.

**Relationships** (many-to-one, single direction):

| From (many) | To (one) |
| --- | --- |
| fact_scenario[scenario], fact_scenario_bridge[scenario] | dim_scenario[scenario] |
| fact_scenario[date], fact_risk_opportunity_months[date] | DimDate[Date] |
| fact_scenario[account] | dim_account[account] |
| fact_scenario[entity] | dim_entity[entity] |
| fact_risk_opportunity_months[item_id] | log_risks_opportunities[item_id] |

**Page 7: Scenarios** (the "close the gap" page)
- Slicer: `dim_scenario[name]` (single select), and `DimDate[Year]` = 2027.
- Cards: `Scenario Gross USD`, `Base Gross USD`, `Scenario vs Base USD`, `Full Year Budget USD`.
- Waterfall chart: category = `fact_scenario_bridge[label]`, Y = `Scenario EBITDA Effect USD`, filtered to year 2027. It shows how each driver moves EBITDA from the base.
- Table from `dim_scenario`: name, description, drivers.

**Page 8: Risks and opportunities**
- Cards: `Outlook Gross USD`, `Outlook Expected USD`, `Outlook Worst Case USD`, `Outlook Best Case USD`.
- Table from `log_risks_opportunities`: item_id, type, title, owner, amount_usd, probability, expected_value_usd, status. Conditional formatting: risks red, opportunities green.

## 9. Save and share

Save the `.pbix` file and commit it to `powerbi/`. Take screenshots of every page for the portfolio site.
