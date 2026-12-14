# Power BI report

A ready-made report in **Power BI Desktop** (free, Windows): 14 pages, 38 tables, 162 measures. It is a Power BI project (`.pbip`), so the model, the measures and every page are already in the files. You open it and refresh. No Power BI Pro licence or work account is needed.

The report reads the CSV files in this repository's `data/` folder straight from GitHub, so after a refresh it shows the latest data that CI built.

## Open it (about 5 minutes)

1. Install or update **Power BI Desktop** from the Microsoft Store. The report uses the current project format (PBIR and TMDL) and the Fluent 2 base theme, so an old version may not open it.
2. On GitHub, choose **Code > Download ZIP** and unzip it (or clone the repository).
3. Open `powerbi/ITCostForecast.pbip` (double-click it, or **File > Open** in Power BI Desktop).
4. The pages open with empty visuals because no data is stored in the files. Choose **Home > Refresh** and wait about a minute.
5. If Power BI asks how to connect to `raw.githubusercontent.com`, choose **Anonymous** and **Connect**. Each query reads one file, so Power BI does not ask about privacy levels.
6. Save (**Ctrl + S**) to keep the refreshed data with the project, or **File > Save as** a `.pbix` to share a single file.

## Forecast cycles: which version am I looking at?

FP&A locks a forecast cycle after every month-end close: `FC-2026-06` to `FC-2026-11`. A cycle is the actuals up to its cutoff plus the forecast it made for the months after. The latest locked cycle is the **version of record**.

Every page has a **Forecast cycle** slicer at the top right, synced: a cycle picked on one page holds on all of them. Each page then shows the actuals to that cycle's close plus that cycle's forecast (Actuals vs budget, IGCS, Showback and Reconciliation show the months to the close; the division pages split that cycle's forecast on the key shares of its close month, and cap the Month slicer at the close). Two pages are built on the version of record only, so their slicer lists only `FC-2026-11`: Scenarios and Risks and opportunities. Forecast accuracy tests one past cycle against the actuals booked since, so it has its own **Cycle to test** slicer (default `FC-2026-06`). On the IGCS page an earlier cycle shows its own forecast to December 2027; book value and the asset list always come from the version of record.

Four pages (Executive summary, Full-year outlook, Forecast cycles, Portfolio view) have three synced slicers at the top right:

- **Forecast cycle:** the cycle to show. Default `FC-2026-11`, the version of record.
- **Compare to:** `Previous cycle` (default), `Budget`, or any locked cycle by name.
- **Year:** 2026 or 2027. Default 2027, the year the cycles forecast.

A line under the page title says which cycle is shown, its cutoff and what it is compared with. Each cycle is translated to USD at the average FX rate of its cutoff month, so the **Forecast cycles** page splits a change into actual months, the forecast change by P&L group at constant (budget) rates, and FX translation. The P10 to P90 range and the gap left after levers and risks exist for the version of record and the company total only: the risk register and the range have no account or portfolio detail, so they go blank when a visual is filtered by one.

## What you should see after the refresh

These are the same numbers as the web app and the CSVs, rounded. If a page shows something different, a refresh or a relationship went wrong. Cycle pages: `FC-2026-11`, compared with the previous cycle, 2027.

| Page | Cards and checks |
| --- | --- |
| Executive summary | Outlook 335.2M, +18.5M (+5.8%) over budget, +2.5M on the previous cycle, +12.3% on the prior year, 5.4M of the gap left after levers and expected R&O. Waterfall 18.5 − 12.0 − 1.1 = 5.4 |
| Full-year outlook | Outlook 335.2M, budget 316.7M, +18.5M, comparison 332.7M, range 334.9M to 339.8M. Largest account gap: Cloud hosting +10.4M |
| Forecast cycles | 335.2M against 332.7M: +2.5M (+0.7%), of which FX translation +3.2M. Walk: Software −0.5M, Infrastructure −0.3M, People +0.1M, FX +3.2M. Cycles table: 327.2M (June) to 335.2M (November) |
| Scenarios (Downside) | IT cost in EBITDA 313.3M, +12.4M gross against the Base, EBITDA −10.7M, EBIT −10.2M, +31.0M over budget |
| Risks and opportunities | Version of record 302.6M, expected 301.5M, best case 297.1M, worst case 308.0M, net expected −1.1M |
| Portfolio view | RTB 183.7M, CTB 99.4M, products 52.1M, CTB share 29.7%, all portfolios +18.5M over budget |
| Actuals vs budget (2026) | Actuals YTD 271.4M, budget YTD 262.6M, variance +8.8M (+3.4%) ; with `FC-2026-08`: YTD to Aug 194.6M, budget 188.9M, +5.7M (+3.0%) |
| IGCS capitalization (Year 2027, the default) | Capitalized 17.7M (17.67M), all of it forecast (HR system 1.4M until its go-live in Mar 2027, pipeline 16.2M: Customer Portal release 2 7.0M, Mobile App 2.0 6.0M, HR analytics 3.2M); amortization and impairment 21.8M; net effect on EBIT −4.1M; book value at the end of 2027 45.7M. By year: 2025 capitalized 25.6M, amortization 6.9M, EBIT +18.6M, book value 55.5M; 2026 13.5M (of which Dec forecast 0.8M), 20.5M, −7.0M, 49.9M; 2028 0.0M, 20.7M, −20.7M, 24.9M. With `FC-2026-08` (before the pipeline was approved): 2027 capitalized 1.3M, amortization 23.4M, EBIT −22.1M; book value stays on the version of record |
| Showback (2026) | 277.6M shown back, 20,994 employees on average, 14,427 USD per employee a year |
| Forecast accuracy (FC-2026-06) | Backtest error 2.8%, locked cycle error 2.7%, bias −0.6% |
| Reconciliation | "Ties to source GL", unallocated 0.8M (0.1%), 80 keys pending review |
| Month and YTD (Nov 2026, all divisions) | Month actual 25.9M, +1.1M over budget; YTD actual 271.4M, +8.8M (+3.4%); full year 2026 +10.3M (298.6M against 288.3M). Division Research and Development: month 2.5M, YTD 26.6M, +0.9M |
| Division overview (Nov 2026) | YTD 271.4M. By division, YTD: Operations 87.2M, Sales and Marketing 68.0M, Customer Service 45.9M, Research and Development 26.6M, Finance 18.0M, HR and Legal 13.6M, Corporate Functions 12.3M |
| Monthly detail (2026) | Jan to Nov actual, Dec forecast (shaded); the total of the first matrix is 298.6M. With `FC-2026-08`: Sep to Dec shaded, total 297.5M |

## The pages

| Page | Management question |
| --- | --- |
| Executive summary | Where does the year land against budget, what changed since the last cycle, and how does the gap close? |
| Full-year outlook | Which months and accounts drive the gap to budget? |
| Forecast cycles | How has the outlook moved cycle by cycle, and why (business change or FX)? |
| Scenarios | Which levers close the gap, and what if things go wrong? |
| Risks and opportunities | What is not in the forecast yet, and how big could it be? |
| Portfolio view | How does cost split between run, change and products, and which portfolios are over budget? |
| Actuals vs budget | Where are we over or under budget this year, by region, portfolio type, IT function and account? |
| IGCS capitalization (IAS 38) | What is capitalization doing to EBITDA and EBIT, actual and forecast, and what amortization and book value are coming year by year? |
| Showback | Who consumes IT, and what does it cost per employee? |
| Forecast accuracy | How far can we trust the forecast? |
| Reconciliation | Can we trust these numbers? Do they tie to the source GL? |
| Month and YTD (division detail) | For a division's finance manager: how did the month and the year to date go against budget, and where does the full year land, down to portfolio and account? |
| Division overview | Which divisions carry the IT cost, and which are over budget? |
| Monthly detail | Month by month, actual and forecast, by investment type, portfolio, IT function, cost center and account |

**IGCS page.** Actual months to the selected cycle's close plus that cycle's plan. For the version of record (default): the plan capitalizes the HR system build (CTB-HRS) until its go-live in March 2027, then amortizes it over 60 months, and capitalizes the approved pipeline (Customer Portal release 2, Mobile App 2.0, HR analytics module; projects CTB-CPR2, PRD-MOB2, CTB-HRS2, status "Planned") until their go-live in January 2028. Assets in use keep amortizing straight-line. The forecast has no projects after December 2027, so 2028 and 2029 show amortization only. The **Year** slicer (default 2027) sets the cards, the monthly charts and the book value in the assets table; the by-year table always shows 2025 to 2029. Book value moves with FX as well, because assets are held in local currency, so a year's closing value is not exactly opening + capitalized − amortization in USD (FX: 2026 +1.3M, other years under 0.2M); the page says so. The assets table shows each asset's status at the last close (Nov 2026).

**Division detail pages.** A division is a business unit of Example Inc. Its IT cost is each portfolio's cost times the division's share of that portfolio's allocation key (`fact_division_share`): the month's own shares for actual months, the close month's shares for forecast and budget months after it. Budget in actual months uses the same actual shares as the actuals, so a division's variance shows spend, not a shift in key volumes. Held shares do not follow trends after the last actual month (for example R&D's growing share of cloud use), so 2027 division splits are an approximation. These pages use gross IT cost (the budget basis, before IGCS capitalization); the Showback page uses the P&L basis, and the difference is exactly the IGCS postings (6900, 6810, 6820). With no division picked the pages show the company figures, and the divisions add up to the company total. The **Month** slicer lists closed months only (default: the latest); the **Month**, **Division** and **Investment type** slicers keep their choice across the pages that have them (Division on Month and YTD and Monthly detail; IT function and Year on Monthly detail only). Amounts are gross IT cost (the budget basis), the forecast is the selected cycle's (default: the version of record), and the matrices show $K. Forecast and budget months after the cycle's close use the shares of its close month, so each cycle splits its forecast on the keys it knew.

Every page has a title that states the question, a navigation rail on the left, and a footnote that Example Inc is imagined and all data is generated. Red means cost above the reference (budget, previous cycle), green below it. On the Scenarios page the colours follow profit instead: green = profit up. Scenarios and Risks and opportunities are locked to FY2027, because their sources cover FY2027.

## Screenshots for the portfolio

The screenshots in `powerbi/screenshots/` (`01-summary.png` to `14-monthly.png`) come from **File > Export > Export to PDF** after a refresh, with the default slicers, except that the division detail pages show the **Finance** division (Month and YTD: month 1.7M, YTD 18.0M, +0.6M). Each PDF page is rendered at 150 dpi and cropped to the report canvas (`pdftoppm -r 150 -png`), which gives sharp 1942 x 1096 images with no panes or window frame. To redo them, export the PDF again, convert it the same way and keep the file names.

## If it does not open

- **"This file was created in a newer version" or a format error:** update Power BI Desktop and open the file again.
- **The model does not load:** in **File > Options and settings > Options > Preview features**, turn on the options that mention the Power BI project (.pbip) format, PBIR or TMDL, if your version still lists them, and restart.
- **A visual shows an error after the refresh:** note the page and the message. The fix belongs in the generator (below), not in the report.

## How it is built

The report is generated, so it always matches the data and the measures:

- `queries.pq` (Power Query) defines the tables and their column types. Each query reads one CSV.
- `measures.dax` holds every measure, grouped and commented. A `// format:` line above a measure sets its format string.
- `scripts/build-powerbi.ts` turns both into the semantic model (TMDL) and the report pages (PBIR): `npm run build:powerbi`. It also adds the small selection tables (compare_version, message_line, walk_step, gap_step, mix_basis, month_pick), the constant-currency column and the date table. It checks that every column exists in its CSV, that every measure, relationship and visual field exists, that no visual leaves the page and that card labels are short enough for one line.
- The look comes from the generator too: a theme (palette, type scale, one table style, no visual headers) and one background image per page that draws the navigation rail with icons and groups, the white cards with their shadows, the KPI stripes and the context strip. The generator writes each background as SVG to `powerbi/backgrounds/`; `npm run render:powerbi-backgrounds` renders them to 2560 x 1440 PNGs with Playwright (Chromium) and records their hashes in `powerbi/backgrounds/manifest.json`. The PNG sits on each page as an image visual under everything else, so the cards line up with the text on screen and in the PDF export. After a layout change run `npm run render:powerbi-backgrounds && npm run build:powerbi`.
- `test/powerbi.test.ts` fails if the committed project differs from what the generator produces, or if a background PNG was rendered from an older layout.

The files were checked against Microsoft's published JSON schemas for Power BI projects, loaded with Microsoft's own TMDL parser (Analysis Services client library), and opened and refreshed in Power BI Desktop page by page.

Lessons from Power BI Desktop that the generator follows:

- Money is formatted in whole dollars and shown in millions with display units, because visuals ignore `,,` scaling in a format string.
- DAX variables start with `_`: names such as `top` or `status` are refused.
- A query that merges two web sources makes Power BI ask for privacy levels, so the constant-currency amount is a DAX calculated column instead of a merge.
- Filter slicers that should start with everything allow several values; a single-select dropdown without a default selects its first item.
- A page background image does not line up with the visuals (on screen or in the PDF), so the background is an image visual at the bottom of the page.
- Table column widths are only kept with auto-size off, and only without a horizontal scrollbar when they leave about 48 px of the visual's width; the generator scales them to fit.
- Button text sits low in the button, so the navigation labels are textboxes under transparent page-navigation buttons (Ctrl+click in Desktop, click in reading view).
- The visual title is turned off on textboxes: the theme's title setting otherwise reserves a row above the text.

If you change the report in Power BI Desktop, save your own copy as a `.pbix`. Changes saved into the `.pbip` folders are overwritten the next time the generator runs.

### Model at a glance

- **Star schema:** a date table (`DimDate`, built from `dim_period`, marked as the date table; month cuts use `DimDate[Month Start]`) and the dimensions entity, account, IT cost center, portfolio, asset, business unit, forecast version and scenario. `fact_division_share` relates to the date, portfolio and business unit, and filters no cost table: the Div measures apply it only when a division is picked. Facts relate many-to-one with single-direction filters. Keys on the fact tables are hidden, so users slice by the dimensions.
- **Measures** sit in the `_Measures` table, in folders by topic: actuals and budget, forecast cycles, scenarios, risks and opportunities, gap closure and mix, IGCS, showback, reconciliation, division detail, report text and colours. USD measures are whole dollars; percentages have one decimal.
- **Source:** the `BaseUrl` parameter points to the `data/` folder on GitHub. Point it at a local folder path only if you also change `fnLoadCsv` to `File.Contents`.
