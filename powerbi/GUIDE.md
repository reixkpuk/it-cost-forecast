# Power BI report

A ready-made report in **Power BI Desktop** (free, Windows): 8 pages, 30 tables, 66 measures. It is a Power BI project (`.pbip`), so the model, the measures and every page are already in the files. You open it and refresh. No Power BI Pro licence or work account is needed.

The report reads the CSV files in this repository's `data/` folder straight from GitHub, so after a refresh it shows the latest data that CI built.

## Open it (about 5 minutes)

1. Install or update **Power BI Desktop** from the Microsoft Store. The report uses the current project format (PBIR and TMDL), so an old version may not open it.
2. On GitHub, choose **Code > Download ZIP** and unzip it (or clone the repository).
3. Open `powerbi/ITCostForecast.pbip` (double-click it, or **File > Open** in Power BI Desktop).
4. The pages open with empty visuals because no data is stored in the files. Choose **Home > Refresh**.
5. If Power BI asks how to connect to `raw.githubusercontent.com`, choose **Anonymous** and **Connect**. If it asks about privacy levels, choose **Public**.
6. To share a single file, choose **File > Save as** and save a `.pbix`.

## What you should see after the refresh

These are the same numbers as the web app and the CSVs, rounded. If a page shows something different, a refresh or a relationship went wrong.

| Page | Filter | Cards |
| --- | --- | --- |
| Full-year outlook | FY2027 | Outlook 335.2M, budget 316.7M, outlook vs budget +18.5M (+5.8%) |
| Actuals vs budget | 2026 | Actuals YTD 271.4M, budget YTD 262.6M, variance YTD +8.8M (+3.4%) |
| Reconciliation | All months | "Ties to source GL", unallocated 0.8M (0.1%), 80 keys pending review |
| IGCS capitalization | 2026 | Capitalized 12.7M, amortization 15.3M, impairment 3.6M, net effect on EBIT −6.2M, 4.7% of IT cost capitalized |
| Showback | 2026 | 277.6M shown back, about 21,000 employees, about 14,400 USD per employee a year |
| Forecast accuracy | Version FC-2026-06 | Backtest error 2.8%, locked version error 2.7%, bias −0.6% |
| Scenarios | FY2027, Downside | IT cost in EBITDA 328.9M, EBITDA −10.0M and EBIT −9.5M against the Base, +31.0M over budget |
| Risks and opportunities | FY2027 | Forecast of record 318.9M, expected 317.8M, best case 313.4M, worst case 324.3M |

## The pages

| Page | Management question |
| --- | --- |
| Full-year outlook | Will we land on budget next year, and which accounts drive the gap? |
| Actuals vs budget | Where are we over or under budget this year, by region and portfolio? |
| Reconciliation | Can we trust these numbers? Do they tie to the source GL? |
| IGCS capitalization (IAS 38) | What is capitalization doing to EBITDA and EBIT now, and what amortization is coming? |
| Showback | Who consumes IT, and what does it cost per employee? |
| Forecast accuracy | How far can we trust the forecast? |
| Scenarios | Which levers close the gap, and what if things go wrong? |
| Risks and opportunities | What is not in the forecast yet, and how big could it be? |

Every page has a short title that states the question, and a note that Example Inc is imagined and all data is generated. The year filter is locked on the two FY2027 pages (Scenarios, Risks and opportunities), because their sources cover FY2027.

## Screenshots for the portfolio

After the refresh, take one screenshot per page (Windows: **Win + Shift + S**) and save them as `powerbi/screenshots/01-outlook.png` to `08-risks.png`.

## If it does not open

- **"This file was created in a newer version" or a format error:** update Power BI Desktop and open the file again.
- **The model does not load:** in **File > Options and settings > Options > Preview features**, turn on the options that mention the Power BI project (.pbip) format, PBIR or TMDL, if your version still lists them, and restart.
- **A visual shows an error after the refresh:** note the page and the message. The fix belongs in the generator (below), not in the report.

## How it is built

The report is generated, so it always matches the data and the measures:

- `queries.pq` (Power Query) defines the tables and their column types.
- `measures.dax` holds every measure, grouped and commented.
- `scripts/build-powerbi.ts` turns both into the semantic model (TMDL) and the report pages (PBIR): `npm run build:powerbi`. It checks that every column exists in its CSV and that every measure, relationship and visual field exists.
- `test/powerbi.test.ts` fails if the committed project differs from what the generator produces.

The files were checked against Microsoft's published JSON schemas for Power BI projects and loaded with Microsoft's own TMDL parser (Analysis Services client library).

If you change the report in Power BI Desktop, save your own copy as a `.pbix`. Changes saved into the `.pbip` folders are overwritten the next time the generator runs.

### Model at a glance

- **Star schema:** a date table (`DimDate`, built from `dim_period`, marked as the date table) and the dimensions entity, account, IT cost center, portfolio, asset, business unit, forecast version and scenario. Facts relate many-to-one with single-direction filters. Keys on the fact tables are hidden, so users slice by the dimensions.
- **Measures** sit in the `_Measures` table, in folders by topic. USD measures are whole dollars; percentages have one decimal.
- **Source:** the `BaseUrl` parameter points to the `data/` folder on GitHub. Point it at a local folder path only if you also change `fnLoadCsv` to `File.Contents`.
