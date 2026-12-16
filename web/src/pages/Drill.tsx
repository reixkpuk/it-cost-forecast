import { useEffect, useMemo, useRef } from "react";
import { ACCOUNTS, IT_FUNCTIONS, LAST_ACTUAL } from "../../../src/engine/masterdata";
import {
  LEVELS, LEVEL_NAMES, glLines, labelOf, varianceBy, varianceMap, varianceTotal, type DrillFilter, type Level, type VarianceRow,
} from "../../../src/engine/executive";
import { getModel } from "../model";
import { EXEC_YEARS, RECORD_VERSION, execRows, type ExecYear } from "../exec";
import { downloadCsv, millions, monthLabel, pct, signedUsdM, usd, usdM } from "../format";
import { YearSwitch } from "../components/YearSwitch";

const GL_ROWS_SHOWN = 250;

/** USD millions with one decimal and a true minus sign; tiny values print as 0.0. */
const heatValue = (c: number) => {
  const s = (Math.abs(c) / 1e8).toFixed(1);
  return s === "0.0" ? s : `${c < 0 ? "−" : "+"}${s}`;
};

export function Drill({ year, setYear, filter, setFilter }: {
  year: ExecYear;
  setYear: (y: ExecYear) => void;
  filter: DrillFilter;
  setFilter: (f: DrillFilter) => void;
}) {
  const budget = getModel().data.budget;
  const level: Level | null = LEVELS.find((l) => !filter[l]) ?? null;
  const total = useMemo(() => varianceTotal(execRows(), budget, year, filter), [year, JSON.stringify(filter)]);
  const rows = useMemo(() => (level ? varianceBy(execRows(), budget, year, level, filter) : []), [year, level, JSON.stringify(filter)]);
  const lines = useMemo(() => (level ? [] : glLines(execRows(), year, filter)), [year, level, JSON.stringify(filter)]);
  const isEmpty = Object.keys(filter).length === 0;
  // After a drill step the pressed control is gone: move focus to the new level's heading (WCAG 2.4.3).
  const first = useRef(true);
  const key = JSON.stringify(filter);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    document.getElementById("drill-level-title")?.focus();
  }, [key]);

  const remove = (l: Level) => {
    const next = { ...filter };
    delete next[l];
    setFilter(next);
  };
  const crumbs = LEVELS.filter((l) => filter[l]);

  return (
    <div className="main exec">
      <section className="page-head">
        <div>
          <h2>Drill-down</h2>
          <p className="muted">Total → IT function → portfolio → account → GL lines. Outlook = actuals to {monthLabel(LAST_ACTUAL)} + forecast {RECORD_VERSION}. Answers "where does this variance come from?" on the spot.</p>
        </div>
        <YearSwitch years={EXEC_YEARS} year={year} setYear={setYear} />
      </section>

      <nav className="crumbs" aria-label="Drill-down path">
        <button type="button" className={`crumb ${isEmpty ? "on" : ""}`} onClick={() => setFilter({})} aria-current={isEmpty ? "location" : undefined}>All IT cost</button>
        {crumbs.map((l) => (
          <span key={l} className="crumb-item">
            <span aria-hidden="true">›</span>
            <span className="crumb on">
              {LEVEL_NAMES[l]}: <strong>{labelOf(l, filter[l]!)}</strong>
              <button type="button" className="crumb-x" aria-label={`Remove ${LEVEL_NAMES[l]} ${labelOf(l, filter[l]!)}`} onClick={() => remove(l)}>×</button>
            </span>
          </span>
        ))}
      </nav>

      <div className="tiles">
        <Tile label="Outlook" value={usdM(total.outlook)} note={`${usdM(total.actual)} actual + ${usdM(total.forecast)} forecast`} />
        <Tile label="Budget" value={usdM(total.budget)} />
        <Tile label="Variance" value={signedUsdM(total.variance)} tone={total.variance > 0 ? "bad" : "good"} note={total.variancePct === null ? "No budget" : `${pct(total.variancePct)} of budget`} />
        <Tile label="Materiality" value={total.material ? "Material" : "Below"} note="Above 5% and $0.25M needs commentary" />
      </div>

      {isEmpty && <VarianceMap year={year} open={setFilter} />}

      {level ? (
        <LevelTable level={level} rows={rows} total={total} year={year} open={(key) => setFilter({ ...filter, [level]: key })} />
      ) : (
        <section className="card">
          <header className="card-head">
            <div>
              <h3 id="drill-level-title" tabIndex={-1}>GL lines, FY{year}</h3>
              <p className="muted">
                {lines.length.toLocaleString("en-US")} lines by entity, cost center and month. Actual lines are the reconciled source GL (fact_allocated);
                forecast lines are the locked forecast of record (fact_forecast).{lines.length > GL_ROWS_SHOWN ? ` The first ${GL_ROWS_SHOWN} are shown; the CSV has all.` : ""}
              </p>
            </div>
            <div className="card-actions">
              <button type="button" className="ghost" onClick={() => downloadCsv(`gl-lines-fy${year}.csv`,
                ["period", "type", "entity", "cost_center", "account", "portfolio_id", "amount_usd"],
                lines.map((l) => [l.period, l.isActual ? "actual" : "forecast", l.entity, l.costCenter, l.account, l.portfolioId, (l.amountUsd / 100).toFixed(2)]))}>CSV</button>
            </div>
          </header>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
            <table>
              <thead>
                <tr><th scope="col">Month</th><th scope="col">Type</th><th scope="col">Entity</th><th scope="col">Cost center</th><th scope="col">Account</th><th scope="col">Portfolio</th><th scope="col" className="num">USD</th></tr>
              </thead>
              <tbody>
                {lines.slice(0, GL_ROWS_SHOWN).map((l, i) => (
                  <tr key={i}>
                    <td>{monthLabel(l.period)}</td>
                    <td>{l.isActual ? "Actual" : "Forecast"}</td>
                    <td>{l.entity}</td>
                    <td>{l.costCenter}</td>
                    <td>{l.account}</td>
                    <td>{l.portfolioId}</td>
                    <td className="num">{usd(l.amountUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "good" | "bad" }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className={`tile-value ${tone ? `tone-${tone}` : ""}`}>{value}</div>
      {note && <div className="tile-note muted">{note}</div>}
    </div>
  );
}

function LevelTable({ level, rows, total, year, open }: { level: Level; rows: VarianceRow[]; total: VarianceRow; year: number; open: (key: string) => void }) {
  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h3 id="drill-level-title" tabIndex={-1}>By {LEVEL_NAMES[level].toLowerCase()}, FY{year}</h3>
          <p className="muted">Pick a line to go one level down. ● = material variance.</p>
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" onClick={() => downloadCsv(`drill-${level}-fy${year}.csv`,
            [LEVEL_NAMES[level].toLowerCase().replace(/ /g, "_"), "actual_usd_m", "forecast_usd_m", "outlook_usd_m", "budget_usd_m", "variance_usd_m", "variance_pct", "material"],
            rows.map((r) => [r.label, millions(r.actual), millions(r.forecast), millions(r.outlook), millions(r.budget), millions(r.variance), r.variancePct === null ? "" : r.variancePct.toFixed(4), r.material ? "yes" : "no"]))}>CSV</button>
        </div>
      </header>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
        <table>
          <thead>
            <tr>
              <th scope="col">{LEVEL_NAMES[level]}</th>
              <th scope="col" className="num">Actual</th>
              <th scope="col" className="num">Forecast</th>
              <th scope="col" className="num">Outlook</th>
              <th scope="col" className="num">Budget</th>
              <th scope="col" className="num">Variance</th>
              <th scope="col" className="num">%</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <button type="button" className="link" onClick={() => open(r.key)}>{r.label}</button>
                  {r.material && <span className="material-dot" title="Material variance" aria-label="material variance"> ●</span>}
                </td>
                <td className="num">{usdM(r.actual, 2)}</td>
                <td className="num">{usdM(r.forecast, 2)}</td>
                <td className="num">{usdM(r.outlook, 2)}</td>
                <td className="num">{usdM(r.budget, 2)}</td>
                <td className={`num ${r.variance > 0 ? "tone-bad" : r.variance < 0 ? "tone-good" : ""}`}>{signedUsdM(r.variance, 2)}</td>
                <td className="num">{r.variancePct === null ? "–" : pct(r.variancePct)}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Total</td>
              <td className="num">{usdM(total.actual, 2)}</td>
              <td className="num">{usdM(total.forecast, 2)}</td>
              <td className="num">{usdM(total.outlook, 2)}</td>
              <td className="num">{usdM(total.budget, 2)}</td>
              <td className="num">{signedUsdM(total.variance, 2)}</td>
              <td className="num">{total.variancePct === null ? "–" : pct(total.variancePct)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Heatmap of the variance to budget: IT function by account. Every cell prints its value; color only adds emphasis. */
function VarianceMap({ year, open }: { year: number; open: (f: DrillFilter) => void }) {
  const cells = useMemo(() => varianceMap(execRows(), getModel().data.budget, year), [year]);
  const max = Math.max(1, ...cells.map((c) => Math.abs(c.cell.variance)));
  const accounts = ACCOUNTS.filter((a) => cells.some((c) => c.account === a.code));
  const at = (fn: string, acct: string) => cells.find((c) => c.itFunction === fn && c.account === acct)?.cell;
  return (
    <section className="card" data-tour="heatmap">
      <header className="card-head">
        <div>
          <h3>Variance map, FY{year}</h3>
          <p className="muted">Outlook less budget by IT function and account, USD millions. Red = above budget, blue = below; ● = material. Pick a cell to drill down.</p>
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" onClick={() => downloadCsv(`variance-map-fy${year}.csv`, ["it_function", "account", "outlook_usd_m", "budget_usd_m", "variance_usd_m", "material"],
            cells.map((c) => [labelOf("itFunction", c.itFunction), c.account, millions(c.cell.outlook), millions(c.cell.budget), millions(c.cell.variance), c.cell.material ? "yes" : "no"]))}>CSV</button>
        </div>
      </header>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
        <table className="heatmap">
          <thead>
            <tr>
              <th scope="col">IT function</th>
              {accounts.map((a) => <th key={a.code} scope="col" className="num" title={a.name}>{a.code}<span className="heat-name">{a.name}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {IT_FUNCTIONS.map((f) => (
              <tr key={f.code}>
                <th scope="row">{f.name}</th>
                {accounts.map((a) => {
                  const c = at(f.code, a.code);
                  if (!c) return <td key={a.code} className="num muted">–</td>;
                  const share = Math.round((Math.abs(c.variance) / max) * 55);
                  const color = c.variance > 0 ? "var(--down)" : "var(--up)";
                  return (
                    <td key={a.code} className="num heat" style={{ background: `color-mix(in srgb, ${color} ${share}%, transparent)` }}>
                      <button type="button" className="heat-btn" onClick={() => open({ itFunction: f.code, account: a.code })}
                        aria-label={`${f.name}, ${a.name}: ${signedUsdM(c.variance, 2)}${c.material ? ", material" : ""}`}>
                        {heatValue(c.variance)}{c.material ? " ●" : ""}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
