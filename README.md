# IT cost forecast for management decisions

A portfolio project: an IT cost reporting and forecasting tool for an imagined global company, **Example Inc**. It has about 20,000 employees, 6 legal entities and reports in USD. It turns two General Ledgers into reconciled, decision-ready numbers. Later phases add IGCS capitalization, forecasting, scenarios, an AI assistant and a Power BI report.

All data is generated. No real company data is used.

## Status

| Phase | Content | Status |
| --- | --- | --- |
| 1 | Data foundation, GL reconciliation, Power BI starter | Done |
| 2 | IGCS capitalization (IAS 38), showback to business units | Planned |
| 3 | Forecasting with backtests | Planned |
| 4 | Scenarios and AI assistant | Planned |
| 5 | Executive web app and demo polish | Planned |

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

## Run it

Requires Node.js 22.

```bash
npm ci
npm test              # property tests: allocated totals always equal the source GL
npm run build:data    # writes the star-schema CSVs to data/
```

GitHub Actions (`.github/workflows/build-data.yml`) runs the tests and rebuilds `data/` on every push to `main`.

## Data model

| Table | Content |
| --- | --- |
| `fact_gl_source` | Source GL actuals, in local currency and USD |
| `fact_gl_portfolio` | Portfolio GL as received, with its own codes |
| `fact_allocated` | Reconciled actuals by portfolio: original, allocated variance, final, rule, status |
| `fact_recon_exceptions` | Every key that needed a rule other than automatic allocation |
| `control_totals` | Source vs allocated USD per entity and month |
| `fact_budget`, `fact_drivers`, `fact_fx_rates` | Budget, operational drivers, exchange rates |
| `dim_*`, `map_*` | Entities, accounts, IT cost centers, portfolios, periods, code mappings |

## Power BI

See [`powerbi/GUIDE.md`](powerbi/GUIDE.md). It builds the starter report in the free Power BI Desktop, using the CSVs in this repository.

## Project structure

```
src/engine/       calculation engine (TypeScript): generator, reconciliation, money and FX helpers
scripts/          build-data (CSV build), approve-closed-months (demo approvals)
test/             unit and property tests (Vitest, fast-check)
config/           FP&A approvals of above-tolerance variances
data/             generated star-schema CSVs (built by CI)
powerbi/          Power Query, DAX and the step-by-step report guide
```
