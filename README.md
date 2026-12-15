# IT cost forecast for management decisions

A portfolio project: an IT cost reporting and forecasting tool for an imagined global company, **Example Inc**. It has about 20,000 employees, 6 legal entities and reports in USD. It turns two General Ledgers into reconciled, decision-ready numbers. Later phases add IGCS capitalization, forecasting, scenarios, an AI assistant and a Power BI report.

All data is generated. No real company data is used.

**Case study:** [docs/case-study.md](docs/case-study.md) tells the story for management and recruiters: the problem, the approach, the controls and the key figures.

## Status

| Phase | Content | Status |
| --- | --- | --- |
| 1 | Data foundation, GL reconciliation, Power BI starter | Done |
| 2 | IGCS capitalization (IAS 38), asset roll-forward, showback to business units | Done |
| 3 | Forecasting with backtests and locked monthly versions | Done |
| 4 | Scenarios, risks and opportunities, AI assistant | Done: engine and web app pages |
| 5 | Power BI report: 14 pages with forecast cycle selection and division detail, opens ready-made | Done: generated, checked and opened in Power BI Desktop (division pages added 2026-12-14); screenshots in `powerbi/screenshots/` |
| 6 | Executive web app and demo polish | In progress: Summary, Drill-down, IT KPIs, guided tour, "Explain this forecast" and Methodology done; demo video next (needs the PC) |

## What phase 1 does

1. **Generates the data** for Example Inc, using a fixed seed so every build is identical:
   - **Source GL:** 36 months of IT cost actuals, the source of truth. About 270 million USD a year across 10 accounts and 36 IT cost centers.
   - **Portfolio GL:** the same costs by RTB, CTB and product portfolio. It deliberately does not match the source: missing lines, late bookings, legacy codes, credit notes, reclassifications.
   - **FX rates:** monthly average and closing rates, plus budget rates, for 6 currencies.
   - **Drivers:** IT FTEs, contractors, employees, licence seats and cloud units.
   - **Budgets:** FY2024 to FY2027.
2. **Reconciles the portfolio GL to the source GL.** The source always wins. Each portfolio absorbs the variance in proportion to its share: `final_i = P_i + (S - ΣP) × P_i / ΣP`. Edge cases follow explicit rules (see below). Anything that cannot be allocated safely is parked on an `UNALLOC` portfolio, so totals always tie.
3. **Checks the control totals.** For every entity and month, allocated USD equals source GL USD to the cent. The build fails if they don't.

### Reconciliation rules

| Case | Rule |
| --- | --- |
| Variance within 5% **or** within 1,000 USD | Allocated proportionally and automatically |
| Variance above both thresholds | Parked on Unallocated until FP&A approves (`config/approved_reviews.csv`), then allocated |
| Source amount, no portfolio lines | Split by the last 3 months of portfolio shares, otherwise Unallocated |
| Portfolio lines, no source amount | Moved if the source booked them a month earlier or later (timing), otherwise removed and logged |
| Opposite signs, or lines that nearly cancel out | Never allocated automatically; flagged for review |
| Rounding | Leftover cents go to the largest line, in local currency and in USD |

## What phase 2 adds

1. **Hardware register:** an annual refresh every January, depreciated straight line over 36 months. The GL's hardware depreciation (account 6800) is derived from it.
2. **IGCS capitalization (IAS 38):** for in-house software projects, development-phase cost is capitalized from the reconciled actuals:
   - **Scope:** internal payroll and on-costs (IAS 38.66) and contractors, by the share of development hours in time tracking, plus 60% of external services.
   - **Expensed:** research-phase cost (IAS 38.54), SaaS configuration (IFRIC agenda decision, April 2021), and anything after the software is available for use.
   - **Booking:** gross cost stays in the GL. The engine posts a credit to *Capitalized own work* (6900).
3. **Amortization and impairment:** straight line from the available-for-use month (IAS 38.97), with an IAS 36 impairment of the Partner API in October 2026. The remaining value is re-spread over the remaining life.
4. **Roll-forward:** opening, additions, amortization, impairment, FX difference and closing net book value, for every asset and month. The outlook runs to December 2029.
5. **Showback:** each portfolio's P&L cost is split to 7 business units by its allocation key (users, tickets, headcount, cloud tags or revenue). Showback ties to total IT P&L cost.

| Year | IGCS capitalized | IGCS amortization and impairment |
| --- | --- | --- |
| 2024 | 29.3M USD | 0 |
| 2025 | 25.6M USD | 6.9M USD |
| 2026 (Jan–Nov) | 12.7M USD | 18.9M USD |

In 2026, amortization overtakes new capitalization: the EBITDA benefit of earlier years now comes back as a cost. This is exactly what management needs to see before approving the next build.

## What the forecast (phase 3) adds

Each account follows one route, chosen by FP&A in `config/forecast_methods.csv`:

| Route | Accounts | How |
| --- | --- | --- |
| Schedule | Hardware depreciation, IGCS amortization | From the asset register, including the planned January refresh and planned IGCS additions |
| Driver | IT payroll and on-costs, licences, cloud hosting | IT FTE plan × cost per FTE (April salary round, March bonus); seats × price (6% January uplift); cloud units × unit price |
| Statistical | Contractors, SaaS, telecom, maintenance, external services | Run rate, linear trend, or seasonal naive + growth |

- **Each version sees only its own past.** A version locked at a month-end close uses GL lines posted up to that close, reconciled as of that close, and drivers, time tracking and FX rates up to it. Lines booked later (for example a late timing difference) cannot change it.
- **Locked versions:** FC-2026-06 to FC-2026-11, one per close. `config/locked_versions.csv` holds a SHA-256 hash of each version's lines, and the data build fails if a locked version changes. FC-2026-11 was re-locked once, on 2026-12-14, to add the IGCS pipeline approved at the November close (an explained correction; earlier versions are unchanged).
- **Planning basis:** forecasts run per entity, account and cost center in local currency. They are split to portfolios by the latest shares, respecting portfolio end dates, and translated at the cutoff month's rate. Tables tie to the cent in local currency; USD totals of different tables can differ by a few cents, because each line is translated on its own.
- **Dated configuration:** FP&A approvals (`config/approved_reviews.csv`) count from the close at which they were given, and forecast methods (`config/forecast_methods.csv`) from their `effective_from` month, so neither can change a version locked earlier.
- **Hardware:** the planned January 2027 refresh is in both the 6800 forecast and the asset roll-forward (status "Planned").
- **IGCS in the forecast:** the forecast keeps capitalizing the HR system's development cost until it is available for use (March 2027): 0.8M USD planned for December 2026 and 1.4M USD for 2027. It also includes the **IGCS pipeline** approved by the IT investment board at the November 2026 close (`IGCS_PIPELINE` in `src/engine/masterdata.ts`): Customer Portal release 2 (from Jan 2027, 40% of development hours), Mobile App 2.0 (from Apr 2027, 45%) and an HR analytics module (from Apr 2027, 30%), all available for use in January 2028. Each phase is a separate new-functionality project that meets IAS 38.57 on its own; its development share excludes maintenance of the software already in use (IAS 38.20), which stays expensed. Each phase capitalizes part of its portfolio's forecast development cost and becomes its own asset (`dim_asset.project_id`, status "Planned"), amortized from go-live. Pipeline capitalization in 2027: 16.2M USD, so 17.7M USD in total. A phase counts only in versions whose cutoff is on or after the close that approved it. The forecast holds no new projects after its horizon (Dec 2027), so 2028 and 2029 show amortization only. Actual and planned rows are flagged (`is_actual`), so plan never mixes into actuals. Impairments are never forecast.

### How accurate is it?

Two backtests, both with 12 origins (cutoffs from November 2025 to October 2026, each with at least 24 months of history) and a 13-month horizon. Errors are in USD at each origin's cutoff rate, so FX moves do not count as forecast error.

| Backtest | What it tests | Used for |
| --- | --- | --- |
| **Forecast of record** | The whole pipeline (schedule, driver and statistical routes), re-run at each origin | WAPE and bias per account, the P10–P90 band of every account and of the total |
| **Method comparison** | Run rate, linear trend and seasonal naive + growth on entity-level series | The workbench: FP&A's choice next to the alternatives |

- **WAPE of the forecast of record:** 1.3% (hardware depreciation) to 4.8% (contractors) per entity, account and month.
- **Band:** P10–P90 of relative errors by horizon. The total band comes from errors of the total, so errors that offset across accounts do not widen it. A horizon with fewer than 6 observations keeps the last observed median and widens with the square root of the horizon.
- **Locked versions vs actuals:** `fact_version_accuracy` compares each locked version with the actuals booked since, per entity, account and month.
- **Plan vs actual, on purpose.** The generator lets 2026 depart from plan, so the backtest measures real forecast error: hiring runs at 6% a year from April 2026 against the 4% HR plan, the January 2026 licence renewal brought 8% instead of 6%, and cloud consumption grows 0.5% a month faster from April 2026. Budgets and the forecast's assumptions stay on the plan.

**Budget basis:** budgets cover gross IT cost before IGCS capitalization (including hardware depreciation). The IGCS effect (capitalization, amortization, impairment) is reported separately in the P&L view.

**FY2027 outlook (version FC-2026-11):** gross IT cost of 335.2M USD against a budget of 316.7M USD, 18.5M USD (5.8%) over. Cloud hosting drives 56% of the gap (66.3M vs 55.9M USD) and contractors 29% (47.5M vs 42.1M USD). The outlook has risen at every close since June (327.2M USD), as the faster hiring and cloud growth show up in the actuals. The backtest band for the year (monthly P10 and P90 added up, which assumes errors move together) is 334.9M to 339.8M USD: in the backtest, the forecast has tended to land slightly below actuals.

## What milestone 2 adds: scenarios, risks and the AI assistant

**Scenarios.** A scenario is the forecast of record plus named driver changes. The engine applies them one at a time and re-runs the IGCS step after each, so every driver's effect on EBITDA and EBIT is measured on its own (the bridge).

| Driver | What it changes |
| --- | --- |
| Hires | Payroll and on-costs of one cost center, from each hire's start month, at that cost center's cost per FTE |
| Salary increase, cloud usage, licence price | Payroll and on-costs, cloud hosting, or software licences, by a percent from a month |
| FX rate | Translation of one currency to USD from a month (local amounts stay the same) |
| Overlay | A percent or a USD amount on any account, IT function, entity or portfolio |
| Go-live date | Moves an IGCS project's go-live: capitalization runs longer, amortization starts later |
| Capitalization rate | The capitalized share of development cost |

FY2027 effect on EBITDA against the base (version FC-2026-11):

| Scenario | Drivers | EBITDA | EBIT |
| --- | --- | --- | --- |
| Upside | Cloud usage and licence prices 5% under plan | +4.9M USD | +4.9M USD |
| Downside | Cloud usage +15%, licence prices +8%, HR system 3 months late | −10.7M USD | −10.2M USD |
| Savings levers | Contractors −15% and cloud −10% from April, external services −10% | +11.2M USD | +11.2M USD |

The savings levers close 12.0M USD of the 18.5M USD gross gap to budget; in EBITDA they are worth 11.2M USD, because part of the contractor cost they remove would have been capitalized in the pipeline projects. The HR system delay alone improves 2027 EBITDA by 1.7M USD, because three more months of development cost are capitalized (and the HR analytics phase starts later), and then costs 0.3M USD a year more amortization from 2028. That trade-off is what management needs before it accepts a delay.

**Risks and opportunities.** `config/risks_opportunities.csv` is FP&A's register of items not yet in the forecast, each with an amount, a probability and an owner. For FY2027: 5.4M USD of risks and 5.5M USD of opportunities, a net expected effect of −1.1M USD. The outlook is shown as expected, worst case and best case.

**AI assistant.** The Finance Manager writes guidance in plain language, for example "We hire 4 developers in Poland in Q2 2027". Claude returns structured adjustments, one per driver, in a fixed JSON format (structured outputs). Claude never calculates amounts. The app checks every adjustment against the dimension tables and the forecast months, the engine computes the effect, and the Finance Manager approves or rejects each one.
- **Demo mode** (default) answers the example instructions with prepared answers in the same format, so no API key is needed.
- **Live mode** calls the Claude API (`claude-opus-5-5`) from the browser with the visitor's own API key, kept only for the browser tab. The request turns on Anthropic's server-side fallback, so a declined request is retried on a fallback model.

### The web app

`web/` is a React app that runs the same engine in the browser: it loads the FP&A configuration files and rebuilds the forecast of record on the page (about half a second), so every number equals the published CSVs (a test checks the Base line by line). There is no server.

- **Scenarios:** the FP&A set (Base, Upside, Downside, Savings levers) and scenarios built in the browser. KPI tiles for FY2027 (IT cost in EBITDA, EBITDA and EBIT effect, gross cost against budget), the monthly trend against the Base, the bridge by driver (EBITDA or EBIT, by year), the table by account, and the risks and opportunities range on the Base. Every chart has a table view and a CSV download.
- **AI assistant:** demo or live mode, example instructions, proposed adjustments with their FY2027 EBITDA effect, approve or reject, the working forecast "Base + approved adjustments", and the adjustment log with a CSV download.
- **Roles:** a "Viewing as" switch shows who does what. The FP&A analyst builds scenarios and asks the assistant; only the Finance Manager approves adjustments; the CFO and a business unit head read.
- **Storage:** saved scenarios and the adjustment log stay in the browser's IndexedDB; "Reset demo" clears them. The API key for live mode is kept in the tab's session storage only.
- **Trust stamp:** actuals closed to Nov 2026, the locked version of record, and how many entity-months tie to the cent.

### The executive pages (milestone 3)

The executive layer (`src/engine/executive.ts`) answers the questions management asks, in order. Its basis is **gross IT cost**, the basis of the budget: the reconciled actuals to the close (`fact_allocated`) plus the forecast of record after it (`fact_forecast`, accounts 6100 to 6800). The definitions are the same as the Power BI measures *Outlook Gross USD*, *Outlook vs Budget USD* and *Remaining Gap USD*, so the app and the report show the same numbers.

- **Summary** (the landing page, FY2026 or FY2027): three headline numbers (full-year outlook with its backtested P10–P90 range, monthly bands added up and so conservative, outlook against budget, gap left after the savings levers and the expected risks and opportunities), three key messages, the variance by IT function (click a bar to drill down), the gap-closure bridge, the monthly outlook against budget, the variance commentary, the IGCS capitalized-versus-amortization outlook to 2029, and the risks register.
- **Variance commentary:** every account variance above **5% and $0.25M** gets a line; smaller ones roll into "Other". The engine drafts each line from its own figures (size, largest IT function and portfolio, closed months against budget, forecast method). Only the Finance Manager edits and signs off; the sign-off is kept in the browser and can be downloaded as CSV.
- **Drill-down:** total → IT function → portfolio → account → GL lines, with a variance map (IT function by account) as the starting point. Every level adds up to its parent, and the GL lines add up to the level above (tested).
- **IT KPIs**, grouped by the decision they support: IT cost per employee, people cost per IT FTE, contractor share, cloud cost per unit, licence cost per seat, change-the-business share, IGCS capitalization rate and amortization per dollar capitalized, FY2024 to FY2027. Volumes after the close follow the forecast's own planning assumptions (hiring plan, employee growth, cloud-unit trend).
- **2-minute tour:** seven steps across the pages (outlook, gap, commentary, variance map, KPIs, scenarios, AI assistant).
- **Explain this forecast** (on the Summary): a plain-English explanation of the outlook against budget. `src/engine/explain.ts` builds the **facts** for the year (headline figures, every material account with its share of the gap and forecast method, the largest IT functions, the P10–P90 band, levers and register), each with an id and the exact text of its value. Demo mode prepares the explanation from the facts; live mode asks Claude (`src/ai/explain.ts`, structured output: a headline and points, each citing the fact ids it uses). **Control:** `checkExplanation` rejects any explanation that cites an unknown fact or whose text holds a dollar or percent figure that is not one of its cited facts, so no number on screen comes from the model. Each point shows its sources.
- **Methodology** (`#/method`): scope and basis, the two-ledger reconciliation, the forecast route per account with backtest WAPE and bias (from `config/forecast_methods.csv` and `data/fact_forecast_accuracy.csv`), the locked versions with their fingerprints (`config/locked_versions.csv`), IAS 38 / IAS 36 treatment, scenarios and materiality, where AI is used and how it is controlled, and the limits. The tables read the same files as the engine, so the page cannot drift from the forecast.

Headline FY2027 (FC-2026-11): outlook $335.2M against a budget of $316.7M (+$18.5M, +5.8%); savings levers −$12.0M and expected risks and opportunities −$1.1M leave $5.4M open. Material variances: cloud hosting +$10.4M, contractors +$5.4M, external IT services +$1.0M.

`test/executive.test.ts` ties the executive figures to `data/` to the cent: outlook, budget, gap closure (savings scenario and register), the P10–P90 band file against the forecast of record, the drill-down sums, the commentary coverage, and the amortization outlook against `fact_pl_postings`.

`test/explain.test.ts` ties the facts to the headline, checks that the prepared explanation passes the control for both years, and that the control rejects a figure Claude adds (live mode with a stubbed API).

`test/web-model.test.ts` checks the pages against `data/`: the Base hashes to the locked FC-2026-11, and the actual months, the scenario effects and the risks range tie to the cent.

CSV downloads from the web app (amounts in USD millions, two decimals, computed in the browser from the same engine):

| File | Rows |
| --- | --- |
| `it-cost-in-ebitda-by-month.csv` | Month, actual or forecast, Base and the selected scenario |
| `bridge-ebitda-fy2027.csv`, `bridge-ebit-fy2028.csv`, ... | Bridge step, driver and its effect for the chosen measure and year (positive = profit up) |
| `fy2027-by-account.csv` | Account, Base, the selected scenario and the change in cost |
| `risks-opportunities-fy2027.csv` | Open register items with probability, cost effect and expected effect (positive = cost up) |
| `adjustment-log.csv` | Time, guidance, model or prepared answer, adjustment, reason, FY2027 EBITDA effect, decision and role |
| `outlook-vs-budget-by-function-fy2027.csv`, `gap-closure-fy2027.csv`, `monthly-outlook-vs-budget.csv` | Summary charts: outlook, budget and variance by IT function; gap-closure steps; monthly outlook and budget |
| `variance-commentary-fy2027.csv` | Version, year, line, outlook, budget, variance, materiality, status, who signed off, and the commentary text |
| `igcs-amortization-outlook.csv` | Year, capitalized, amortization, impairment and net EBIT effect (positive = cost), 2024 to 2029 |
| `variance-map-fy2027.csv`, `drill-<level>-fy2027.csv`, `gl-lines-fy2027.csv` | Drill-down: IT function by account; the current level; the GL lines (USD, not millions) |
| `it-kpis.csv` | KPI, decision it supports, value by year (USD, share or ratio, not millions) and definition |

FY2026 versions of the year-based files carry `fy2026` in the name.

## Run it

Requires Node.js 22.

```bash
npm ci
npm test              # property tests: allocated totals always equal the source GL
npm run build:data    # writes the star-schema CSVs to data/; fails if controls, showback or locked versions break
npm run lock:versions # records the hash of each forecast version (only for a deliberate, explained change)
npm run build:powerbi # writes the Power BI project (model and pages) from powerbi/queries.pq and measures.dax
npm run render:powerbi-backgrounds # renders the page backgrounds (powerbi/backgrounds/) to PNG; needs Playwright
npm run dev:web       # the web app on a local dev server
npm run build:web     # static build of the web app in web/dist (relative paths, works from any folder)
npm run preview:web   # serves the static build locally
```

GitHub Actions (`.github/workflows/build-data.yml`) runs the type check and the tests, builds the web app, and rebuilds `data/` on every push to `main`.

## Data model

| Table | Content |
| --- | --- |
| `fact_gl_source` | Source GL actuals, in local currency and USD |
| `fact_gl_portfolio` | Portfolio GL as received, with its own codes |
| `fact_allocated` | Reconciled actuals by portfolio: original, allocated variance, final, rule, status |
| `fact_recon_exceptions` | Every key that needed a rule other than automatic allocation |
| `control_totals` | Source vs allocated USD per entity and month |
| `fact_budget`, `fact_drivers`, `fact_fx_rates` | Budget, operational drivers, exchange rates |
| `fact_capitalization` | IGCS cost capitalized, by line, with the development share used; `is_actual` separates actuals from the plan of the forecast of record |
| `fact_asset_rollforward` | Net book value roll-forward per asset and month, to 2029 |
| `fact_pl_postings` | Engine postings: capitalization credit (6900), amortization (6810), impairment (6820); actual months, then the outlook to 2029 |
| `fact_time_tracking` | Share of development-phase hours per IGCS project, entity and month |
| `fact_showback`, `fact_allocation_keys` | IT cost by business unit, and the key volumes behind it |
| `fact_division_share` | Each portfolio's cost share by business unit (division) and month, to 2027: the month's key shares for actual months, the last actual month's shares for forecast months; each portfolio and month adds up to exactly 1 (Power BI division detail pages) |
| `dim_asset`, `dim_business_unit` | IGCS and hardware assets with status and IGCS project (`project_id`: the portfolio, or a pipeline phase such as CTB-CPR2), and the business units |
| `fact_forecast`, `dim_forecast_version` | Forecast lines of every locked version (method, LC and USD), and the version list |
| `fact_forecast_methods` | Workbench: the forecast of record next to the statistical alternatives, per entity and account, with P10–P90 bands (latest version) |
| `fact_forecast_accuracy` | Backtest WAPE and bias per account: the forecast of record (`basis = record`) and each statistical method (`basis = comparison`, ranked) |
| `fact_forecast_band` | P10–P90 band of the total gross forecast of record, by month |
| `fact_version_accuracy` | Each locked version against the actuals booked since, per entity, account and month, at the cutoff rate |
| `dim_scenario`, `fact_scenario` | The forecast of record under each scenario (Base, Upside, Downside, Savings levers) |
| `fact_scenario_bridge` | Effect of each scenario driver on EBITDA and EBIT, by year |
| `log_risks_opportunities`, `fact_risk_opportunity_months` | The risks and opportunities register, and each open item spread over its months |
| `dim_*`, `map_*` | Entities, accounts, IT cost centers, portfolios, periods, code mappings |

## Power BI

Open `powerbi/ITCostForecast.pbip` in the free Power BI Desktop and choose **Refresh**: the model, 162 measures and 14 pages are already in the files. A **Forecast cycle** slicer on every page picks any locked monthly cycle (default: the version of record) and holds the choice across pages: each page shows the actuals to that cycle's close plus that cycle's forecast (Scenarios and Risks and opportunities are built on the version of record only; Forecast accuracy has its own cycle to test). A **Compare to** slicer sets the comparison (previous cycle, budget or any cycle); the Forecast cycles page walks the change into actual months, business change at constant rates and FX. Three **division detail** pages serve the finance managers of each division (business unit) below the executive pages: a **Month** slicer (closed months) gives the month, year to date and full year against budget; a division overview; and a monthly matrix of actual and forecast months (forecast months shaded) by investment type (RTB, CTB, product), portfolio, IT function, cost center and account, in $K. The IGCS page shows capitalization, amortization and book value as actual plus forecast, year by year to 2029. The data comes from the CSVs in `data/` on GitHub (`main`), so a change shows in the report after it is pushed and CI has rebuilt the data. See [`powerbi/GUIDE.md`](powerbi/GUIDE.md) for the steps and the numbers each page should show.

Screenshots of all 14 pages (forecast cycle FC-2026-11, compared with the previous cycle, FY2027) are in [`powerbi/screenshots/`](powerbi/screenshots/), for example the executive summary:

![Power BI executive summary](powerbi/screenshots/01-summary.png)

The project is generated from `powerbi/queries.pq` and `powerbi/measures.dax` by `npm run build:powerbi`, and `test/powerbi.test.ts` keeps the committed files in step with the generator. Its look (navigation rail, cards, icons) comes from one generated background per page in `powerbi/backgrounds/`, rendered to PNG by `npm run render:powerbi-backgrounds`.

## Project structure

```
src/engine/       calculation engine (TypeScript): generator, reconciliation, assets (IGCS, hardware), showback,
                  forecast, scenarios, risks and opportunities, executive layer (outlook, drill-down, KPIs)
src/ai/           AI assistant: adjustment format and checks, system prompt, demo answers, Claude API client
web/              web app (React, Vite, ECharts): summary, drill-down, IT KPIs, scenarios and AI assistant pages
scripts/          build-data (CSV build), build-powerbi (Power BI project), lock-versions, approve-closed-months
test/             unit and property tests (Vitest, fast-check)
config/           FP&A approvals, forecast method per account, locked version hashes, risks and opportunities
data/             generated star-schema CSVs (built by CI)
powerbi/          Power BI project (ITCostForecast.pbip), its Power Query and DAX sources, and the guide
```
