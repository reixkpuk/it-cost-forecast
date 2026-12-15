# Case study: an IT cost forecast that management can act on

> **Imagined company, real methods.** Example Inc and every number below are generated data. The rules, controls and accounting follow how IT finance works in a real IFRS group.

**In one line:** I built an IT cost reporting and forecasting tool that takes two General Ledgers that disagree, ties them to the cent, forecasts the year with a measured error band, and tells the CFO and CIO how big the gap to budget is, where it comes from and which levers close it.

| | |
| --- | --- |
| **Company (imagined)** | Example Inc: about 20,000 employees, 6 legal entities, 6 currencies, reporting in USD under IFRS |
| **Scope** | IT cost of about $270M a year: 10 accounts, 36 IT cost centers, RTB/CTB and product portfolios, 7 business units |
| **Audience** | CFO, CIO, IT leadership, Finance Manager, FP&A |
| **Delivered** | Calculation engine (TypeScript), executive web app, Power BI report (14 pages), AI-assisted adjustments |
| **Code** | [github.com/reixkpuk/it-cost-forecast](https://github.com/reixkpuk/it-cost-forecast) |

## Key figures

| | FY2027, forecast of record FC-2026-11 |
| --- | --- |
| Full-year outlook | **$335.2M** gross IT cost |
| Budget | $316.7M |
| Gap to budget | **+$18.5M (+5.8%)**; cost grows 12.3% on FY2026 while the budget allowed 6.0% |
| Where it comes from | Cloud hosting 56% of the gap, contractors 29% |
| Backtested range (P10 to P90) | $334.9M to $339.8M |
| Savings levers | close $12.0M of the gap |
| Risks and opportunities (expected) | −$1.1M |
| Gap still open | **$5.4M**, the number management has to decide on |
| Forecast error (WAPE, 12 backtest origins) | 1.3% to 4.8% per entity, account and month |
| Reconciliation | 216 of 216 entity-months tie to the cent |

![Executive summary: outlook, gap to budget, gap after levers and risks, variance by IT function and the gap-closure bridge](images/m3-summary.png)

## 1. The problem

IT is one of the largest shared costs in a global company, and one of the hardest to steer. Three things usually get in the way:

1. **Two versions of the truth.** The statutory GL records cost by entity, account and cost center. Management thinks in portfolios: run the business (RTB), change the business (CTB) and products. The portfolio view is kept separately and never quite matches: missing lines, late bookings, legacy codes, credit notes and reclassifications. Meetings start with "whose number is right?" instead of "what do we do?".
2. **A forecast nobody can test.** A spreadsheet roll-forward gives one number with no record of how wrong it was last time, and it changes quietly after the fact.
3. **Capitalized software hides the trend.** Under IAS 38, development cost of in-house software is capitalized and amortized later. Years of heavy building flatter EBITDA, and the amortization comes back as cost just when the next investment is being approved.

The CFO and CIO need one trusted number, an honest range around it, the reason for every material variance, and the effect of each lever before they pull it.

## 2. The approach

### Reconcile first: the source GL always wins

The portfolio GL is reconciled to the source GL for every entity, account, cost center and month. Each portfolio absorbs the difference in proportion to its share, and explicit rules handle the edge cases:

| Case | Rule |
| --- | --- |
| Difference within 5% or $1,000 | Allocated automatically, in proportion |
| Difference above both thresholds | Parked on "Unallocated" until FP&A approves it |
| Source cost with no portfolio lines | Split by the last 3 months' shares |
| Portfolio lines with no source cost | Moved if the source booked them a month earlier or later, otherwise removed and logged |
| Opposite signs or lines that nearly cancel | Never allocated automatically; flagged for review |

Every case that needs a rule is logged: about 1,150 exceptions over 36 months, including 953 above tolerance that need an FP&A approval and 13 timing differences. Totals always tie, because anything that cannot be allocated safely stays visible on "Unallocated".

### Account for capitalized software properly

Internally generated software (IGCS) follows IAS 38: only development-phase cost is capitalized (payroll and contractors by the share of development hours, plus part of external services); research, SaaS configuration (IFRIC agenda decision, April 2021) and anything after go-live are expensed. Amortization starts when the asset is available for use, and an IAS 36 impairment is booked when a project's value falls. The asset roll-forward runs to 2029.

The insight for management: in 2026, amortization ($18.9M to November) overtakes new capitalization ($12.7M). The EBITDA benefit of earlier years is now coming back as cost.

### Forecast with the method that fits each cost

| Route | Accounts | How |
| --- | --- | --- |
| Schedule | Hardware depreciation, IGCS amortization | From the asset register, with the planned January hardware refresh |
| Driver | Payroll, licences, cloud | IT FTE plan × cost per FTE; seats × price; cloud units × unit price |
| Statistical | Contractors, SaaS, telecom, maintenance, external services | Run rate, trend or seasonal pattern, chosen by FP&A |

Forecasts run per entity, account and cost center in local currency, then translate to USD, so FX and volume effects stay separate.

### Measure the forecast before trusting it

The whole forecast pipeline is re-run at 12 past month-ends (November 2025 to October 2026) and compared with what actually happened. That gives an error rate per account (WAPE 1.3% to 4.8%) and a P10 to P90 band around the total. To make the test honest, the generated 2026 actuals deliberately depart from plan (faster hiring, a larger licence uplift, faster cloud growth), while the budget and the forecast assumptions stay on plan.

### Lock every version

One forecast version is locked at each monthly close (FC-2026-06 to FC-2026-11). Each version sees only the data available at its own close, and a SHA-256 hash of its lines is stored; the build fails if a locked version ever changes. The outlook can be traced close by close: it rose from $327.2M in June to $335.2M in November as faster hiring and cloud growth reached the actuals.

## 3. Controls

| Control | What it guarantees |
| --- | --- |
| Control totals | Allocated cost equals the source GL for every entity and month, to the cent; the build fails otherwise |
| Money in integer cents | No rounding drift; leftover cents go to the largest line, in local currency and USD |
| Approval gate | Large differences wait for a dated FP&A approval; a later approval can never change a locked version |
| Locked, hashed versions | The forecast that management saw cannot be rewritten |
| Segregation of duties | FP&A builds scenarios and proposes adjustments; only the Finance Manager approves adjustments and signs off commentary |
| Tests that tie | 91 automated tests tie the web pages, the Power BI definitions and the published CSVs to the same numbers; every build is deterministic |
| Independent review | Each milestone passed a controls review and a QA review before release. Both blocked releases and were fixed first, for example wording that implied capitalization "saves" cost, and a gap-closure measure that mixed scopes under a filter |

## 4. What management gets

### The executive summary: one page, three numbers

Outlook, gap to budget and the gap left after savings levers and risks, with three key messages written from the figures, the variance by IT function and a bridge that shows how the gap closes. A trust stamp on every page states the close date, the locked version of record and how many entity-months tie.

### Drill-down: "where does this come from?" answered on the spot

Total → IT function → portfolio → account → GL lines, starting from a variance map of IT function by account. Every level adds up to its parent. Variances above **5% and $0.25M** are material and need commentary; the engine drafts each line from its own figures and the Finance Manager edits and signs it off. For FY2027 three accounts are material: cloud hosting (+$10.4M), contractors (+$5.4M) and external IT services (+$1.0M).

![Drill-down: variance map by IT function and account, with material cells marked](images/m3-drill-down.png)

### IT KPIs grouped by the decision they support

| Decision | KPI, FY2027 |
| --- | --- |
| Set IT charges to business units | IT cost per employee: $15,623 (+10.0% on FY2026) |
| Hire employees or use contractors | People cost per IT FTE: $115,209; contractor share of people cost: 26.2% |
| Control cloud and licence spend | Cloud cost per unit: $40.22 (−2.5%); licence cost per seat per month: $121.25 (+5.9%) |
| Fund new builds | CTB share, IGCS capitalization rate, amortization per dollar capitalized |

![IT KPIs grouped by the decision they support, FY2024 to FY2027](images/m3-it-kpis.png)

### Scenarios and levers, with the EBITDA and EBIT effect

A scenario is the forecast plus named driver changes (hires, salary round, cloud usage, licence price, FX, overlays, go-live dates, capitalization rate). Each driver's effect is measured on its own, so the bridge shows what each decision is worth.

| Scenario, FY2027 | EBITDA effect |
| --- | --- |
| Upside: cloud and licences 5% under plan | +$4.9M |
| Downside: cloud +15%, licences +8%, HR system 3 months late | −$10.7M |
| Savings levers: contractors −15%, cloud −10%, external services −10% | +$11.2M (gross cost −$12.0M) |

One trade-off management needs before accepting a delay: the HR system slipping three months *improves* 2027 EBITDA by $1.7M, because three more months of development are capitalized; the larger asset then comes back as amortization in the following years.

![Scenarios: downside bridge by driver against the base forecast](images/m2-scenarios-downside.png)

### AI-assisted adjustments, with finance in control

The Finance Manager can write guidance in plain language, for example "We hire 4 developers in Poland in Q2 2027". Claude turns it into structured adjustments; it never calculates amounts. The app validates each adjustment, the engine computes the effect, and nothing enters the working forecast until the Finance Manager approves it. Every proposal and decision is logged.

### Power BI for the people who live in it

The same model ships as a 14-page Power BI report that opens ready-made, with forecast cycle, comparison and year selection on every page and three division pages for the finance managers below the CFO, so a finance team can keep working in the tool it already uses.

## 5. Results

- **One number, trusted.** Every entity-month ties to the source GL to the cent, and the screen, the Power BI report and the CSVs show the same figures.
- **The gap is explained, not just reported.** $18.5M over budget, 85% of it from cloud and contractors, and a clear path: levers close $12.0M, leaving $5.4M for a management decision.
- **The forecast has a track record.** Errors of 1.3% to 4.8% are measured, not claimed, and every past version is locked.
- **Capitalization is visible.** Management sees when amortization overtakes new capitalization, and what a project delay really costs.
- **Decisions are owned.** FP&A prepares, the Finance Manager approves, the CFO and CIO decide; every step is logged.

## 6. What this shows

- **Cost control:** turning raw ledger data into a reconciled, explainable view of where IT money goes.
- **Forecasting discipline:** methods matched to cost behaviour, backtested, versioned and locked.
- **IFRS judgment:** IAS 38 capitalization and amortization, IAS 36 impairment, and a clear line between budget basis (gross cost) and P&L effect.
- **Management reporting:** a page that answers the questions in the order a CFO asks them, with materiality and signed-off commentary.
- **Controls mindset:** totals that must tie, approvals that are dated, versions that cannot change, and reviews that can stop a release.
- **Tooling:** TypeScript engine with automated tests, a React web app, Power BI, and AI used where it helps but kept under finance's control.

---

All data is generated for an imagined company, Example Inc. No real company data is used. Full method, data model and run instructions: [README](../README.md).
