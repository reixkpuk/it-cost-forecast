import { useEffect, useRef, useState } from "react";
import type { Explanation, Fact } from "../../../src/engine/explain";
import { checkExplanation, preparedExplanation } from "../../../src/engine/explain";
import { sessionKey } from "../store";

/**
 * "Explain this forecast": a plain-English explanation of the outlook against budget. Demo mode prepares it from
 * the engine's facts; live mode asks Claude with the key saved on the AI assistant page. Either way every figure
 * is checked against the facts before it is shown, and each point lists the facts behind it.
 */
export function ExplainCard({ year, facts }: { year: number; facts: Fact[] }) {
  const hasKey = sessionKey.get() !== "";
  const [mode, setMode] = useState<"demo" | "live">(hasKey ? "live" : "demo");
  const [result, setResult] = useState<{ explanation: Explanation; source: string; year: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const out = useRef<HTMLDivElement>(null);
  const byId = new Map(facts.map((f) => [f.id, f]));

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [year]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "live") {
        // The Claude SDK loads only when someone asks, so the first page stays light.
        const { explainForecast } = await import("../../../src/ai/explain");
        setResult({ ...(await explainForecast(facts, { mode: "live", apiKey: sessionKey.get() })), year });
      } else {
        setResult({ explanation: preparedExplanation(facts), source: "prepared from the engine's figures", year });
      }
      setTimeout(() => out.current?.focus(), 0);
    } catch (e) {
      const { AssistantError } = await import("../../../src/ai/client");
      setError(e instanceof AssistantError ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const shown = result && result.year === year ? result : null;
  const checked = shown ? checkExplanation(shown.explanation, facts).length === 0 : false;

  return (
    <section className="card explain" aria-label="Explain this forecast">
      <header className="card-head">
        <div>
          <h3>Explain this forecast, FY{year}</h3>
          <p className="muted">
            A plain-English explanation of the outlook against budget. The engine calculates every figure; the explanation only puts
            them into words, and each figure is checked against the engine before it is shown.
          </p>
        </div>
        <div className="card-actions">
          {hasKey && (
            <select aria-label="Who writes the explanation" value={mode} onChange={(e) => setMode(e.target.value as "demo" | "live")}>
              <option value="live">Claude (your key)</option>
              <option value="demo">Prepared (no AI)</option>
            </select>
          )}
          <button type="button" className="primary" onClick={run} disabled={busy}>{busy ? "Explaining…" : shown ? "Explain again" : "Explain this forecast"}</button>
        </div>
      </header>
      {!hasKey && !shown && (
        <p className="muted small">Demo mode: the explanation is prepared from the engine's figures. Add your Claude API key on the AI assistant page to have Claude write it.</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {shown && (
        <div ref={out} tabIndex={-1} aria-live="polite">
          <p className="explain-headline">{shown.explanation.headline.text}</p>
          <ul className="explain-points">
            {shown.explanation.points.map((p, i) => (
              <li key={i}>
                {p.text}
                <span className="explain-src small muted">
                  Source: {p.fact_ids.filter((id) => id !== "year" && !id.endsWith("_name")).map((id) => byId.get(id)).filter((f): f is Fact => !!f).map((f) => `${f.label} ${f.value}`).join("; ")}
                </span>
              </li>
            ))}
          </ul>
          {shown.explanation.caveat && <p className="muted small">{shown.explanation.caveat}</p>}
          <p className="small muted">
            <span className={`dot ${checked ? "ok" : "bad"}`} aria-hidden="true" />
            {checked ? "Every figure ties to the engine." : "Some figures do not tie to the engine."} Written by: {shown.source}.
          </p>
        </div>
      )}
    </section>
  );
}
