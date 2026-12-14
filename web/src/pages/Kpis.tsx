import { LAST_ACTUAL } from "../../../src/engine/masterdata";
import type { Kpi } from "../../../src/engine/executive";
import { KPI_YEARS, execKpis } from "../exec";
import { downloadCsv, monthLabel, pct } from "../format";

const fmt = (k: Kpi, v: number | null | undefined): string => {
  if (v === null || v === undefined) return "–";
  if (k.unit === "share") return `${(v * 100).toFixed(1)}%`;
  if (k.unit === "ratio") return `${v.toFixed(2)}×`;
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 1000 ? 2 : 0, minimumFractionDigits: v < 1000 ? 2 : 0 })}`;
};

/** Year label: FY2024 and FY2025 are closed; FY2026 mixes actuals and forecast; FY2027 is forecast. */
const yearNote = (y: number) => (`${y}-12` <= LAST_ACTUAL ? "actual" : `${y}-01` <= LAST_ACTUAL ? "outlook" : "forecast");

export function Kpis() {
  const kpis = execKpis();
  const [y0, y1] = [KPI_YEARS.at(-2)!, KPI_YEARS.at(-1)!];
  const decisions = [...new Set(kpis.map((k) => k.decision))];
  return (
    <div className="main exec">
      <section className="page-head">
        <div>
          <h2>IT KPIs</h2>
          <p className="muted">
            Unit costs and mix that management steers by, FY{KPI_YEARS[0]} to FY{y1}. Cost is gross IT cost; FY{y0} is actuals to {monthLabel(LAST_ACTUAL)} plus forecast.
            Volumes after {monthLabel(LAST_ACTUAL)} follow the forecast's own planning assumptions.
          </p>
          <p className="muted small">
            The FY{y1} IGCS figures reflect the asset register: capitalization falls to $1.4M because no new IGCS project is planned beyond
            the forecast horizon yet, so the capitalization rate drops and amortization per dollar capitalized jumps. Read them as "no approved
            pipeline", not as a trend.
          </p>
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" onClick={() => downloadCsv("it-kpis.csv", ["kpi", "decision", ...KPI_YEARS.map((y) => `fy${y}`), "definition"],
            kpis.map((k) => [k.name, k.decision, ...KPI_YEARS.map((y) => (k.values[y] === null || k.values[y] === undefined ? "" : Number(k.values[y]!.toFixed(4)))), k.definition]))}>CSV</button>
        </div>
      </section>

      {decisions.map((d) => (
        <section key={d} className="kpi-group" aria-label={d} data-tour={d === decisions[0] ? "kpis" : undefined}>
          <h3 className="kpi-decision">Decision: {d}</h3>
          <div className="kpi-grid">
            {kpis.filter((k) => k.decision === d).map((k) => {
              const a = k.values[y0];
              const b = k.values[y1];
              const change = a && b !== null && b !== undefined ? b / a - 1 : null;
              const worse = change !== null && (k.better === "lower" ? change > 0 : change < 0);
              const toned = change !== null && k.better !== "neither" && Math.abs(change) >= 0.005;
              return (
                <article key={k.id} className="tile kpi">
                  <div className="tile-label">{k.name}, FY{y1}</div>
                  <div className="tile-value">{fmt(k, b)}</div>
                  {change !== null && (
                    <div className={`tile-delta ${!toned ? "" : worse ? "bad" : "good"}`}>
                      <span aria-hidden="true">{change >= 0 ? "▲ " : "▼ "}</span>{pct(change)} on FY{y0}
                      {toned && <span className="sr-only">{worse ? " (unfavorable)" : " (favorable)"}</span>}
                    </div>
                  )}
                  <table className="kpi-years">
                    <caption className="sr-only">{k.name} by year</caption>
                    <thead><tr>{KPI_YEARS.map((y) => <th key={y} scope="col" className="num">FY{y}<span className="heat-name">{yearNote(y)}</span></th>)}</tr></thead>
                    <tbody><tr>{KPI_YEARS.map((y) => <td key={y} className="num">{fmt(k, k.values[y])}</td>)}</tr></tbody>
                  </table>
                  <p className="muted small">{k.definition}</p>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
