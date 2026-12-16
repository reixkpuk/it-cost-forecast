import methodsCsv from "../../../config/forecast_methods.csv?raw";
import lockedCsv from "../../../config/locked_versions.csv?raw";
import accuracyCsv from "../../../data/fact_forecast_accuracy.csv?raw";
import { parseCsv } from "../../../src/engine/csvparse";
import { ACCOUNTS, COMPANY, ENTITIES, LAST_ACTUAL, LAST_FORECAST } from "../../../src/engine/masterdata";
import { MATERIALITY } from "../../../src/engine/executive";
import { MODEL } from "../../../src/ai/model";
import { RECORD_VERSION } from "../exec";
import { reconciliationTies } from "../model";
import { monthLabel } from "../format";

const ROUTE_TEXT: Record<string, string> = {
  driver: "Driver",
  schedule: "Schedule",
  run_rate: "Run rate",
  linear_trend: "Linear trend",
  seasonal_naive_growth: "Seasonal naive + growth",
};
const p1 = (x: string | undefined) => (x === undefined || x === "" ? "–" : `${(Number(x) * 100).toFixed(1)}%`);
const signedP1 = (x: string | undefined) => {
  if (x === undefined || x === "") return "–";
  const v = Number(x) * 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
};

/**
 * Methodology: how the numbers are made and controlled. The tables come from the same configuration and published
 * files the engine uses, so this page cannot drift from the forecast.
 */
export function Method() {
  const name = (code: string) => ACCOUNTS.find((a) => a.code === code)?.name ?? code;
  const methods = parseCsv(methodsCsv).sort((a, b) => a.account!.localeCompare(b.account!) || b.effective_from!.localeCompare(a.effective_from!))
    .filter((r, i, all) => i === 0 || all[i - 1]!.account !== r.account);
  const accuracy = new Map(parseCsv(accuracyCsv).filter((r) => r.basis === "record").map((r) => [r.account!, r]));
  const locked = parseCsv(lockedCsv);
  const ties = reconciliationTies();

  return (
    <div className="main exec method">
      <section className="page-head">
        <div>
          <h2>Methodology</h2>
          <p className="muted">
            How the numbers on this site are made and controlled, from the ledgers to the outlook. {COMPANY} and all its data are imagined;
            the method is what a real IT finance team would run.
          </p>
        </div>
      </section>

      <section className="card">
        <h3>1. Scope and basis</h3>
        <ul>
          <li>IT cost of a global company with about 20,000 employees and {ENTITIES.length} legal entities, reported in USD under IFRS.</li>
          <li>Ten IT cost accounts by entity, IT function, cost center and portfolio (run the business, change the business and products).</li>
          <li>Budget and outlook are on the same basis: gross IT cost before capitalization of internally generated software (IGCS), including hardware depreciation.</li>
          <li>Actuals are closed to {monthLabel(LAST_ACTUAL)}; the forecast of record {RECORD_VERSION} runs to {monthLabel(LAST_FORECAST)}.</li>
        </ul>
      </section>

      <section className="card">
        <h3>2. Actuals: two ledgers, one number</h3>
        <p>
          The source general ledger is the truth; the portfolio ledger says which investment the cost belongs to. They never match on their own:
          lines are missing or late, codes are old, credit notes land in other months. The engine reconciles them every month:
        </p>
        <ul>
          <li>Small differences (within 5% or $1,000) are spread over the portfolios in proportion to their share.</li>
          <li>Larger differences wait on an Unallocated line until FP&amp;A approves them; approvals count from the close at which they were given.</li>
          <li>Timing differences are moved to the right month; lines with opposite signs are never allocated automatically.</li>
          <li>Control: for every entity and month the allocated cost equals the source ledger to the cent. Today {ties.tie} of {ties.total} entity-months tie, and the build fails if one does not.</li>
        </ul>
      </section>

      <section className="card">
        <h3>3. Forecast: one route per account</h3>
        <p>
          Each account follows the route FP&amp;A chose in the configuration, dated so that a later change cannot alter an earlier version.
          Accuracy is the backtest of the whole pipeline: 12 origins from Nov 2025 to Oct 2026, 13 months ahead, errors per entity, account and month.
        </p>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
          <table>
            <caption className="sr-only">Forecast route and backtest accuracy by account</caption>
            <thead><tr><th scope="col">Account</th><th scope="col">Route</th><th scope="col">Why</th><th scope="col" className="num">WAPE</th><th scope="col" className="num">Bias</th></tr></thead>
            <tbody>
              {methods.map((r) => {
                const a = accuracy.get(r.account!);
                return (
                  <tr key={r.account}>
                    <th scope="row">{r.account} {name(r.account!)}</th>
                    <td>{ROUTE_TEXT[r.method!] ?? r.method}</td>
                    <td>{r.rationale}</td>
                    <td className="num">{p1(a?.wape)}</td>
                    <td className="num">{signedP1(a?.bias)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          WAPE = absolute error divided by actual cost. Bias = net error divided by actual cost; negative means the forecast landed below actuals.
          IGCS capitalization and amortization follow the asset register schedule.
        </p>
        <ul>
          <li><strong>Driver:</strong> volumes times unit cost, for example IT staff times cost per head with the April salary round, or cloud units times unit price.</li>
          <li><strong>Statistical:</strong> run rate, linear trend or seasonal pattern with growth. The workbench compares them on the same backtest, and FP&amp;A picks one.</li>
          <li><strong>Schedule:</strong> the hardware and software asset registers, including the planned January hardware refresh and approved IGCS projects.</li>
          <li><strong>Range:</strong> the P10 to P90 band comes from the backtest's errors by horizon. The full-year band adds up the monthly bands, so it is conservative.</li>
        </ul>
      </section>

      <section className="card">
        <h3>4. Locked versions</h3>
        <p>
          Every month-end close locks a forecast version. Each version sees only its own past: the ledger lines, approvals, drivers and FX rates up to
          its close. A SHA-256 fingerprint of its lines is stored, and the build fails if a locked version changes.
        </p>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
          <table>
            <caption className="sr-only">Locked forecast versions</caption>
            <thead><tr><th scope="col">Version</th><th scope="col">Close</th><th scope="col" className="num">Lines</th><th scope="col">Fingerprint</th></tr></thead>
            <tbody>
              {locked.map((r) => (
                <tr key={r.version}>
                  <th scope="row">{r.version}{r.version === RECORD_VERSION ? " (of record)" : ""}</th>
                  <td>{monthLabel(r.cutoff!)}</td>
                  <td className="num">{Number(r.lines).toLocaleString("en-US")}</td>
                  <td><code title={r.sha256}>{r.sha256!.slice(0, 12)}…</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">{RECORD_VERSION} was re-locked once, as an explained correction, to add the IGCS pipeline approved at its close. Earlier versions are unchanged.</p>
      </section>

      <section className="card">
        <h3>5. Capitalized software (IAS 38) and impairment (IAS 36)</h3>
        <ul>
          <li>Development-phase cost of in-house software is capitalized: internal staff and contractors by their development hours, plus part of external services.</li>
          <li>Research, SaaS configuration and anything after go-live stay expensed.</li>
          <li>Amortization runs straight line from the month the software is available for use; an impairment re-spreads the remaining value over the remaining life.</li>
          <li>The gross cost stays in the ledger and a credit to capitalized own work moves it out of EBITDA, so the budget comparison stays on a gross basis.</li>
        </ul>
      </section>

      <section className="card">
        <h3>6. Scenarios, risks and materiality</h3>
        <ul>
          <li>A scenario is the forecast of record plus named driver changes. Each driver's effect on EBITDA and EBIT is measured on its own, which gives the bridge.</li>
          <li>The risks and opportunities register holds items not yet in the forecast, each with an amount, a probability and an owner. The outlook shows its expected value.</li>
          <li>Material variance: above {(MATERIALITY.share * 100).toFixed(0)}% and ${(MATERIALITY.usd / 1e8).toFixed(2)}M. Every material account gets a commentary line, which the Finance Manager signs off.</li>
        </ul>
      </section>

      <section className="card">
        <h3>7. Where AI is used, and how it is controlled</h3>
        <ul>
          <li>The AI assistant turns a manager's plain-language guidance into structured adjustments. Claude ({MODEL}) never calculates amounts: the engine does, and only the Finance Manager approves.</li>
          <li>"Explain this forecast" puts the engine's figures into words. Every dollar and percent figure in the explanation must be one of the facts the engine supplied; an answer with a figure of its own is rejected.</li>
          <li>Without an API key both features run in demo mode, with prepared answers in the same format. The key stays in the browser tab only.</li>
        </ul>
      </section>

      <section className="card">
        <h3>8. Limits</h3>
        <ul>
          <li>All data is generated with a fixed seed. 2026 departs from plan on purpose (faster hiring and cloud growth, a higher licence uplift), so the backtest measures real forecast error.</li>
          <li>The savings levers and the risks register may overlap, so the gap left after both is indicative.</li>
          <li>The forecast holds no new projects after {monthLabel(LAST_FORECAST)}; later years show amortization only. Impairments are never forecast.</li>
        </ul>
      </section>
    </div>
  );
}
