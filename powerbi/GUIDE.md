# Power BI starter report (phase 1)

This guide builds the first version of the report in **Power BI Desktop** (free, Windows). It takes about an hour, and no Power BI Pro licence or work account is needed. The report reads the CSV files in this repository's `data/` folder, so after a refresh it always shows the latest data.

## What you will build

| Page | Shows | Management question it answers |
| --- | --- | --- |
| Actuals vs Budget | YTD actuals, YTD budget, variance %, the monthly trend and a matrix by IT function | Where are we over or under budget? |
| Reconciliation | Whether the data ties to the source GL, Unallocated cost and the keys waiting for FP&A review | Can we trust these numbers? |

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

## 6. Save and share

Save the `.pbix` file and commit it to `powerbi/`. Take screenshots of both pages for the portfolio site.
