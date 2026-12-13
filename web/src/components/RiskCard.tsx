import { outlookRange } from "../../../src/engine/risks";
import { yearOf } from "../../../src/engine/period";
import { FORECAST_YEAR, getModel, yearFigures } from "../model";
import { downloadCsv, millions, signedUsdM, usdM } from "../format";
import { DataTable } from "./ChartCard";

/** The risks and opportunities register against the Base: the outlook range and the open items. */
export function RiskCard() {
  const m = getModel();
  const y = FORECAST_YEAR;
  const range = outlookRange(m.riskMonths, y);
  const base = yearFigures(m.base, y).ebitdaCost;
  const inYear = new Map<string, { amount: number; expected: number }>();
  for (const r of m.riskMonths) {
    if (yearOf(r.period) !== y) continue;
    const v = inYear.get(r.itemId) ?? { amount: 0, expected: 0 };
    inYear.set(r.itemId, { amount: v.amount + r.amountUsd, expected: v.expected + r.expectedUsd });
  }
  const items = m.risks
    .filter((r) => r.status === "open" && inYear.has(r.itemId))
    .map((r) => ({ r, ...inYear.get(r.itemId)! }))
    .sort((a, b) => Math.abs(b.expected) - Math.abs(a.expected));
  const weighted = {
    risks: items.filter((i) => i.r.type === "risk").reduce((s, i) => s + i.expected, 0),
    opportunities: -items.filter((i) => i.r.type === "opportunity").reduce((s, i) => s + i.expected, 0),
  };
  const rows = items.map(({ r, amount, expected }) => [
    r.itemId, r.title, r.type === "risk" ? "Risk" : "Opportunity", r.owner, signedUsdM(amount), `${Math.round(r.probability * 100)}%`, signedUsdM(expected),
  ]);
  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h3>Risks and opportunities, FY{y}</h3>
          <p className="muted">Open items not in the forecast, as IT cost in EBITDA before any capitalization. Positive = cost up.</p>
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" onClick={() => downloadCsv(`risks-opportunities-fy${y}.csv`,
            ["item_id", "title", "type", "owner", "probability", `cost_effect_fy${y}_usd_m`, `expected_fy${y}_usd_m`],
            items.map(({ r, amount, expected }) => [r.itemId, r.title, r.type, r.owner, r.probability, millions(amount), millions(expected)]))}>CSV</button>
        </div>
      </header>
      <dl className="range">
        <div><dt>Best case</dt><dd>{usdM(base - range.opportunitiesUsd)}</dd><dd className="muted small">every opportunity lands, no risk happens</dd></div>
        <div><dt>Expected</dt><dd>{usdM(base + range.netExpectedUsd)}</dd><dd className="muted small">each item weighted by its probability</dd></div>
        <div><dt>Worst case</dt><dd>{usdM(base + range.risksUsd)}</dd><dd className="muted small">every risk happens, no opportunity lands</dd></div>
      </dl>
      <DataTable header={["ID", "Item", "Type", "Owner", "If it happens", "Probability", "Expected"]} rows={rows} numeric={[4, 5, 6]} csvName="" />
      <p className="muted small">
        If all happen: risks {usdM(range.risksUsd)}, opportunities {usdM(range.opportunitiesUsd)}. Weighted by probability: risks {usdM(weighted.risks)},
        opportunities {usdM(weighted.opportunities)}, net {signedUsdM(range.netExpectedUsd)} on the Base of {usdM(base)}.
      </p>
    </section>
  );
}
