import { useEffect, useMemo, useState } from "react";
import { COMPANY, LAST_ACTUAL } from "../../src/engine/masterdata";
import { versionId } from "../../src/engine/forecast";
import type { Scenario } from "../../src/engine/scenarios";
import { getModel, reconciliationTies } from "./model";
import { monthLabel } from "./format";
import { ROLES, loadLog, loadRole, loadScenarios, resetDemo, saveLog, saveRole, saveScenarios, type LogEntry, type Role } from "./store";
import { useTheme, type ThemeChoice } from "./theme";
import { APPROVED_ID, Scenarios } from "./pages/Scenarios";
import { Assistant } from "./pages/Assistant";

type Page = "scenarios" | "assistant";
/** The page named in the URL hash; other hashes (such as the skip link's) leave the page as it is. */
const pageFromHash = (current: Page = "scenarios"): Page =>
  location.hash.startsWith("#/assistant") ? "assistant" : location.hash.startsWith("#/scenarios") ? "scenarios" : current;

export function App() {
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<Page>(() => pageFromHash());
  const [role, setRole] = useState<Role>("CFO");
  const [saved, setSaved] = useState<Scenario[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [selected, setSelected] = useState("Base");
  const [theme, choice, setChoice] = useTheme();

  useEffect(() => {
    // Let the loading screen paint, then build the model (about half a second) and read browser storage.
    const t = setTimeout(async () => {
      getModel();
      const [r, s, l] = await Promise.all([loadRole(), loadScenarios(), loadLog()]);
      setRole(r);
      setSaved(s);
      setLog(l);
      setReady(true);
    }, 30);
    const onHash = () => setPage((p) => pageFromHash(p));
    window.addEventListener("hashchange", onHash);
    return () => {
      clearTimeout(t);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  const approved: Scenario | null = useMemo(() => {
    const drivers = log.filter((e) => e.decision === "approved").map((e) => e.driver);
    return drivers.length
      ? { id: APPROVED_ID, name: "Base + approved adjustments", description: "Working forecast: the forecast of record plus the AI adjustments the Finance Manager approved.", drivers }
      : null;
  }, [log]);

  const go = (p: Page) => {
    location.hash = p === "assistant" ? "#/assistant" : "#/scenarios";
    setPage(p);
    window.scrollTo(0, 0);
  };
  const changeRole = (r: Role) => {
    setRole(r);
    void saveRole(r);
  };
  const changeSaved = (s: Scenario[]) => {
    setSaved(s);
    void saveScenarios(s);
  };
  const changeLog = (l: LogEntry[]) => {
    setLog(l);
    void saveLog(l);
  };
  const resetAll = async () => {
    await resetDemo();
    setSaved([]);
    setLog([]);
    setSelected("Base");
  };

  return (
    <>
      <a className="skip" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <div>
            <h1 className="brand-name">{COMPANY} · IT Cost Forecast</h1>
            <div className="brand-sub">For CFO, CIO and IT leadership</div>
          </div>
          <span className="badge imagined" title="Every number on this site is generated. Example Inc is not a real company.">Imagined data</span>
        </div>
        <nav className="tabs" aria-label="Pages">
          <a href="#/scenarios" className={page === "scenarios" ? "on" : ""} aria-current={page === "scenarios" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("scenarios"); }}>Scenarios</a>
          <a href="#/assistant" className={page === "assistant" ? "on" : ""} aria-current={page === "assistant" ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("assistant"); }}>AI assistant</a>
        </nav>
        <div className="controls">
          <label className="role">
            <span className="small muted">Viewing as</span>
            <select value={role} onChange={(e) => changeRole(e.target.value as Role)} title={ROLES.find((r) => r.role === role)?.can}>
              {ROLES.map((r) => <option key={r.role} value={r.role}>{r.role}</option>)}
            </select>
          </label>
          <select aria-label="Theme" value={choice} onChange={(e) => setChoice(e.target.value as ThemeChoice)}>
            <option value="system">System theme</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </header>

      {ready ? <TrustStamp /> : null}

      <main id="content" tabIndex={-1}>
        {!ready ? (
          <div className="loading" role="status">
            <div className="spinner" aria-hidden="true" />
            <p>Calculating the forecast in your browser…</p>
            <p className="muted small">The same engine that builds the published data: about 10,000 forecast lines.</p>
          </div>
        ) : page === "scenarios" ? (
          <Scenarios theme={theme} role={role} saved={saved} setSaved={changeSaved} approved={approved} selected={selected} select={setSelected} />
        ) : (
          <Assistant role={role} log={log} setLog={changeLog} approved={approved} openApproved={() => { setSelected(APPROVED_ID); go("scenarios"); }} resetAll={resetAll} savedCount={saved.length} />
        )}
      </main>

      <footer className="foot">
        <p>
          Portfolio project. All company data is imagined: {COMPANY} is not a real company. Scenarios and the adjustment log are saved in
          this browser only. Source: <a href="https://github.com/reixkpuk/it-cost-forecast">github.com/reixkpuk/it-cost-forecast</a>.
        </p>
      </footer>
    </>
  );
}

function TrustStamp() {
  const ties = reconciliationTies();
  const ok = ties.tie === ties.total;
  return (
    <section className="stamp" aria-label="Data status">
      <span><span className="dot ok" aria-hidden="true" />Actuals closed to <strong>{monthLabel(LAST_ACTUAL)}</strong></span>
      <span><span className="dot ok" aria-hidden="true" />Forecast of record <strong>{versionId(LAST_ACTUAL)}</strong>, locked</span>
      <span>
        <span className={`dot ${ok ? "ok" : "bad"}`} aria-hidden="true" />
        Reconciliation: <strong>{ties.tie} of {ties.total}</strong> entity-months tie to the cent
      </span>
    </section>
  );
}
