import { useEffect, useMemo, useState } from "react";
import { COMPANY, LAST_ACTUAL } from "../../src/engine/masterdata";
import { versionId } from "../../src/engine/forecast";
import type { Scenario } from "../../src/engine/scenarios";
import { getModel, reconciliationTies } from "./model";
import { monthLabel } from "./format";
import {
  ROLES, loadCommentary, loadLog, loadRole, loadScenarios, resetDemo, saveCommentary, saveLog, saveRole, saveScenarios,
  type CommentaryBook, type LogEntry, type Role,
} from "./store";
import { useTheme, type ThemeChoice } from "./theme";
import { APPROVED_ID, Scenarios } from "./pages/Scenarios";
import { Assistant } from "./pages/Assistant";
import { Summary } from "./pages/Summary";
import { Drill } from "./pages/Drill";
import { Kpis } from "./pages/Kpis";
import { Method } from "./pages/Method";
import { Tour } from "./components/Tour";
import { PAGES, pageFromHash, type Page } from "./nav";
import type { ExecYear } from "./exec";
import type { DrillFilter } from "../../src/engine/executive";

export function App() {
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<Page>(() => pageFromHash());
  const [role, setRole] = useState<Role>("CFO");
  const [saved, setSaved] = useState<Scenario[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [selected, setSelected] = useState("Base");
  const [book, setBook] = useState<CommentaryBook>({});
  const [year, setYear] = useState<ExecYear>(2027);
  const [filter, setFilter] = useState<DrillFilter>({});
  const [tour, setTour] = useState<number | null>(null);
  const [theme, choice, setChoice] = useTheme();

  useEffect(() => {
    // Let the loading screen paint, then build the model (about half a second) and read browser storage.
    const t = setTimeout(async () => {
      getModel();
      const [r, s, l, c] = await Promise.all([loadRole(), loadScenarios(), loadLog(), loadCommentary()]);
      setRole(r);
      setSaved(s);
      setLog(l);
      setBook(c);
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
    if (location.hash !== `#/${p}`) location.hash = `#/${p}`;
    setPage(p);
    window.scrollTo(0, 0);
  };
  const openDrill = (f: DrillFilter) => {
    setFilter(f);
    go("drill");
  };
  const changeBook = (b: CommentaryBook) => {
    setBook(b);
    void saveCommentary(b);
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
    setBook({});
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
          {PAGES.map((p) => (
            <a key={p.page} href={`#/${p.page}`} className={page === p.page ? "on" : ""} aria-current={page === p.page ? "page" : undefined}
              onClick={(e) => { e.preventDefault(); go(p.page); }}>{p.label}</a>
          ))}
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
        ) : page === "summary" ? (
          <Summary startTour={() => setTour(0)} theme={theme} role={role} year={year} setYear={setYear} book={book} setBook={changeBook} openDrill={openDrill} />
        ) : page === "drill" ? (
          <Drill year={year} setYear={setYear} filter={filter} setFilter={setFilter} />
        ) : page === "kpis" ? (
          <Kpis />
        ) : page === "method" ? (
          <Method />
        ) : page === "scenarios" ? (
          <Scenarios theme={theme} role={role} saved={saved} setSaved={changeSaved} approved={approved} selected={selected} select={setSelected} />
        ) : (
          <Assistant role={role} log={log} setLog={changeLog} approved={approved} openApproved={() => { setSelected(APPROVED_ID); go("scenarios"); }} resetAll={resetAll} savedCount={saved.length} />
        )}
      </main>

      {ready && tour !== null && <Tour step={tour} setStep={setTour} go={(p) => { if (p === "drill") setFilter({}); go(p); }} />}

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
