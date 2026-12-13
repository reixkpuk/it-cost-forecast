import { useMemo, useState } from "react";
import { LAST_ACTUAL } from "../../../src/engine/masterdata";
import { describeDriver, type Scenario } from "../../../src/engine/scenarios";
import { checkAdjustment, type CheckedAdjustment } from "../../../src/ai/adjustments";
import { MODEL } from "../../../src/ai/model";
import { DEMO_PROMPTS } from "../../../src/ai/demo";
import { FORECAST_YEAR, evaluate, getModel, yearFigures } from "../model";
import { downloadCsv, millions, signedUsdM, usdM } from "../format";
import { canApprove, canAsk, canEditScenarios, sessionKey, type LogEntry, type Role } from "../store";
import { DataTable } from "../components/ChartCard";
import { StatTile } from "../components/StatTile";

interface Pending {
  guidance: string;
  source: string;
  clarification: string | null;
  items: (CheckedAdjustment & { effect?: number; decided?: LogEntry["decision"] })[];
}

/** FY2027 EBITDA effect of one driver on its own, against the Base (positive = profit up). */
function effectOf(checked: CheckedAdjustment): number | undefined {
  if (!checked.driver) return undefined;
  const m = getModel();
  const r = evaluate({ id: "one", name: "One adjustment", description: "", drivers: [checked.driver] });
  return yearFigures(m.base, FORECAST_YEAR).ebitdaCost - yearFigures(r, FORECAST_YEAR).ebitdaCost;
}

export function Assistant({ role, log, setLog, approved, openApproved, resetAll, savedCount }: {
  role: Role;
  log: LogEntry[];
  setLog: (l: LogEntry[]) => void;
  approved: Scenario | null;
  openApproved: () => void;
  resetAll: () => void;
  /** Scenarios saved in this browser (Reset demo deletes them too). */
  savedCount: number;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const approvedKeys = new Set(log.filter((e) => e.decision === "approved").map((e) => JSON.stringify(e.driver)));
  const [mode, setMode] = useState<"demo" | "live">(() => (sessionKey.get() ? "live" : "demo"));
  const [key, setKey] = useState(() => sessionKey.get());
  const [keyDraft, setKeyDraft] = useState("");
  const [guidance, setGuidance] = useState(DEMO_PROMPTS[0]!.prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const ask = async () => {
    setBusy(true);
    setError(null);
    setPending(null);
    try {
      const how = mode === "live" ? { mode: "live" as const, apiKey: key } : { mode: "demo" as const };
      // The Claude SDK loads only when someone asks, so the first page stays light.
      const { proposeAdjustments } = await import("../../../src/ai/client");
      const answer = await proposeAdjustments(guidance, LAST_ACTUAL, how);
      const items = answer.proposal.adjustments.map((a) => {
        const c = checkAdjustment(a, LAST_ACTUAL);
        return { ...c, effect: effectOf(c) };
      });
      setPending({ guidance: guidance.trim(), source: answer.source, clarification: answer.proposal.clarification, items });
    } catch (e) {
      const { AssistantError } = await import("../../../src/ai/client");
      setError(e instanceof AssistantError ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const decide = (i: number, decision: LogEntry["decision"]) => {
    if (!pending) return;
    const item = pending.items[i]!;
    if (!item.driver) return;
    const entry: LogEntry = {
      id: `A${Date.now().toString(36)}${i}`,
      at: new Date().toISOString(),
      guidance: pending.guidance,
      source: pending.source,
      driver: item.driver,
      description: describeDriver(item.driver),
      reason: item.adjustment.reason,
      ebitdaEffect2027: item.effect ?? 0,
      decision,
      decidedBy: role,
    };
    setLog([...log, entry]);
    setPending({ ...pending, items: pending.items.map((x, j) => (j === i ? { ...x, decided: decision } : x)) });
  };

  const approvedSummary = useMemo(() => {
    if (!approved) return null;
    const m = getModel();
    const r = evaluate(approved);
    const b = yearFigures(m.base, FORECAST_YEAR);
    const s = yearFigures(r, FORECAST_YEAR);
    return { cost: s.ebitdaCost, effect: b.ebitdaCost - s.ebitdaCost, ebit: b.ebitCost - s.ebitCost };
  }, [approved]);

  return (
    <div className="main single">
      <section className="card intro">
        <h2>AI assistant for the Finance Manager</h2>
        <p>
          Write guidance the way a Finance Manager would say it. Claude turns it into forecast adjustments that use the same drivers as
          the scenarios. Claude only picks the driver, the entity, the months and the size you stated; the forecast engine calculates every
          amount. Nothing changes until the Finance Manager approves.
        </p>
      </section>

      <section className="card">
        <div className="mode-row">
          <div className="segmented" role="radiogroup" aria-label="Assistant mode">
            <button type="button" role="radio" aria-checked={mode === "demo"} className={mode === "demo" ? "on" : ""} onClick={() => setMode("demo")}>Demo</button>
            <button type="button" role="radio" aria-checked={mode === "live"} className={mode === "live" ? "on" : ""} onClick={() => setMode("live")}>Live with Claude</button>
          </div>
          <p className="muted small">
            {mode === "demo"
              ? "Demo mode answers the example instructions below with prepared answers. No key needed."
              : `Live mode calls ${MODEL} from your browser with your own Anthropic API key.`}
          </p>
        </div>
        {mode === "live" && (
          <div className="key-row">
            {key ? (
              <>
                <span className="muted">API key set for this tab (ends …{key.slice(-4)}).</span>
                <button type="button" className="ghost" onClick={() => { sessionKey.clear(); setKey(""); }}>Forget key</button>
              </>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); const k = keyDraft.trim(); if (k) { sessionKey.set(k); setKey(k); setKeyDraft(""); } }}>
                <label className="field wide">
                  <span>Anthropic API key</span>
                  <input type="password" autoComplete="off" spellCheck={false} value={keyDraft} placeholder="sk-ant-…" onChange={(e) => setKeyDraft(e.target.value)} />
                </label>
                <button type="submit" className="primary">Use for this tab</button>
              </form>
            )}
            <p className="muted small">The key stays in this tab's session storage, goes only to api.anthropic.com, and is gone when you close the tab. API calls are billed to your key.</p>
          </div>
        )}

        <div className="chips" aria-label="Example instructions">
          {DEMO_PROMPTS.map((p) => (
            <button key={p.prompt} type="button" className={`chip ${guidance === p.prompt ? "on" : ""}`} onClick={() => setGuidance(p.prompt)}>{p.prompt}</button>
          ))}
        </div>
        <label className="field wide">
          <span>Guidance</span>
          <textarea rows={3} value={guidance} onChange={(e) => setGuidance(e.target.value)} maxLength={2000} />
        </label>
        <div className="ask-row">
          {canAsk(role) ? (
            <button type="button" className="primary" disabled={busy || (mode === "live" && !key)} onClick={ask}>
              {busy ? "Thinking…" : "Propose adjustments"}
            </button>
          ) : (
            <p className="muted">Switch to FP&A analyst or Finance Manager to ask the assistant.</p>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      </section>

      {pending && (
        <section className="card" aria-live="polite">
          <header className="card-head">
            <div>
              <h3>Proposed adjustments</h3>
              <p className="muted small">Answered by {pending.source}. Effects are FY{FORECAST_YEAR}, each adjustment on its own against the Base.</p>
            </div>
          </header>
          {pending.clarification && <p className="note"><strong>Question back:</strong> {pending.clarification}</p>}
          {pending.items.length === 0 && !pending.clarification && <p className="muted">No adjustments proposed.</p>}
          <ol className="proposals">
            {pending.items.map((it, i) => (
              <li key={i} className={it.errors.length ? "invalid" : ""}>
                <div className="proposal-main">
                  <strong>{it.driver ? describeDriver(it.driver) : `${it.adjustment.kind} (cannot be applied)`}</strong>
                  <span className="muted">{it.adjustment.reason}</span>
                  {it.errors.length > 0 && <ul className="errors">{it.errors.map((e, j) => <li key={j}>{e}</li>)}</ul>}
                </div>
                <div className="proposal-effect">
                  {it.effect !== undefined && (
                    <>
                      <span className="small muted">EBITDA effect</span>
                      <span className={`effect ${it.effect > 0 ? "good" : it.effect < 0 ? "bad" : ""}`}>{signedUsdM(it.effect)}</span>
                    </>
                  )}
                </div>
                <div className="proposal-actions">
                  {it.decided ? (
                    <span className={`badge ${it.decided}`}>{it.decided === "approved" ? "Approved" : "Rejected"}</span>
                  ) : it.driver && approvedKeys.has(JSON.stringify(it.driver)) ? (
                    <span className="muted small">Already approved earlier</span>
                  ) : it.driver && canApprove(role) ? (
                    <>
                      <button type="button" className="primary" onClick={() => decide(i, "approved")}>Approve</button>
                      <button type="button" className="ghost" onClick={() => decide(i, "rejected")}>Reject</button>
                    </>
                  ) : it.driver ? (
                    <span className="muted small">Waiting for the Finance Manager</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="card">
        <header className="card-head">
          <div>
            <h3>Forecast with approved adjustments</h3>
            <p className="muted">A working version: the Base plus every approved adjustment, in the order approved. The forecast of record stays locked.</p>
          </div>
          {approved && <div className="card-actions"><button type="button" className="ghost" onClick={openApproved}>Open in Scenarios</button></div>}
        </header>
        {approvedSummary ? (
          <div className="tiles three">
            <StatTile label={`IT cost in EBITDA, FY${FORECAST_YEAR}`} value={usdM(approvedSummary.cost)} delta={`${approved!.drivers.length} approved adjustment${approved!.drivers.length === 1 ? "" : "s"}`} />
            <StatTile label={`EBITDA effect, FY${FORECAST_YEAR}`} value={signedUsdM(approvedSummary.effect)} tone={approvedSummary.effect > 0 ? "good" : approvedSummary.effect < 0 ? "bad" : "neutral"} delta={approvedSummary.effect > 0 ? "Profit up" : approvedSummary.effect < 0 ? "Profit down" : "No change"} />
            <StatTile label={`EBIT effect, FY${FORECAST_YEAR}`} value={signedUsdM(approvedSummary.ebit)} tone={approvedSummary.ebit > 0 ? "good" : approvedSummary.ebit < 0 ? "bad" : "neutral"} />
          </div>
        ) : (
          <p className="muted">No approved adjustments yet. Switch to Finance Manager to approve one.</p>
        )}
      </section>

      <section className="card">
        <header className="card-head">
          <div>
            <h3>Adjustment log</h3>
            <p className="muted">Every decision, kept in this browser only.</p>
          </div>
          <div className="card-actions">
            <button type="button" className="ghost" disabled={log.length === 0} onClick={() => downloadCsv("adjustment-log.csv",
              ["time", "guidance", "answered_by", "adjustment", "reason", "ebitda_effect_fy2027_usd_m", "decision", "decided_by"],
              log.map((e) => [e.at, e.guidance, e.source, e.description, e.reason, millions(e.ebitdaEffect2027), e.decision, e.decidedBy]))}>CSV</button>
            {(canApprove(role) || canEditScenarios(role)) && !confirmReset && (
              <button type="button" className="ghost danger" onClick={() => setConfirmReset(true)}>Reset demo</button>
            )}
          </div>
        </header>
        {confirmReset && (
          <div className="confirm" role="alertdialog" aria-label="Reset demo">
            <span>
              Delete {log.length} log entr{log.length === 1 ? "y" : "ies"} and {savedCount} saved scenario{savedCount === 1 ? "" : "s"} from this browser?
              The approved working forecast goes too. The forecast of record does not change.
            </span>
            <button type="button" className="danger-solid" onClick={() => { setPending(null); setConfirmReset(false); resetAll(); }}>Yes, reset</button>
            <button type="button" className="ghost" onClick={() => setConfirmReset(false)}>Cancel</button>
          </div>
        )}
        {log.length === 0 ? (
          <p className="muted">Nothing decided yet.</p>
        ) : (
          <DataTable
            header={["Time", "Adjustment", "Reason", `EBITDA FY${FORECAST_YEAR}`, "Decision", "By"]}
            rows={[...log].reverse().map((e) => [
              new Date(e.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }), e.description, e.reason, signedUsdM(e.ebitdaEffect2027),
              e.decision === "approved" ? "Approved" : "Rejected", e.decidedBy,
            ])}
            numeric={[3]}
            csvName=""
          />
        )}
      </section>
    </div>
  );
}
