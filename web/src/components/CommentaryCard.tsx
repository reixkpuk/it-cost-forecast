import { useEffect, useState } from "react";
import type { CommentaryDraft, DrillFilter } from "../../../src/engine/executive";
import { RECORD_VERSION } from "../exec";
import { downloadCsv, millions, pct, signedUsdM, usdM } from "../format";
import { canSignOff, type CommentaryBook, type Role } from "../store";

export const commentaryKey = (year: number, key: string) => `${RECORD_VERSION}|${year}|${key}`;

/**
 * Variance commentary: one line per material variance and one for the rest ("Other"). The engine drafts each line
 * from its own figures; the Finance Manager edits it and signs it off. Saved in this browser only.
 */
export function CommentaryCard({ year, drafts, role, book, setBook, openDrill }: {
  year: number;
  drafts: CommentaryDraft[];
  role: Role;
  book: CommentaryBook;
  setBook: (b: CommentaryBook) => void;
  openDrill: (f: DrillFilter) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  // After save, sign-off or cancel the pressed button is gone: put focus back on the line (WCAG 2.4.3).
  const [focusKey, setFocusKey] = useState<string | null>(null);
  useEffect(() => {
    if (!focusKey) return;
    document.getElementById(`cline-${focusKey}`)?.focus();
    setFocusKey(null);
  }, [focusKey]);
  const fm = canSignOff(role);
  const signed = drafts.filter((d) => book[commentaryKey(year, d.key)]?.status === "signed").length;

  const save = (d: CommentaryDraft, status: "edited" | "signed", value: string) => {
    setBook({ ...book, [commentaryKey(year, d.key)]: { text: value.trim() || d.draft, status, by: role, at: new Date().toISOString() } });
    setEditing(null);
    setFocusKey(d.key);
  };
  const reopen = (d: CommentaryDraft) => {
    const e = book[commentaryKey(year, d.key)];
    if (e) setBook({ ...book, [commentaryKey(year, d.key)]: { ...e, status: "edited", by: role, at: new Date().toISOString() } });
    setFocusKey(d.key);
  };

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h3>Variance commentary, FY{year}</h3>
          <p className="muted">
            Every variance above 5% and $0.25M is explained; smaller ones roll into Other. Drafted from the engine's figures, then edited and
            signed off by the Finance Manager. {signed} of {drafts.length} signed off.
          </p>
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" onClick={() => downloadCsv(`variance-commentary-fy${year}.csv`,
            ["version", "year", "line", "outlook_usd_m", "budget_usd_m", "variance_usd_m", "variance_pct", "material", "status", "signed_by", "commentary"],
            drafts.map((d) => {
              const e = book[commentaryKey(year, d.key)];
              return [RECORD_VERSION, year, d.label, millions(d.row.outlook), millions(d.row.budget), millions(d.row.variance), d.row.variancePct === null ? "" : d.row.variancePct.toFixed(4), d.material ? "yes" : "no", e?.status ?? "draft", e?.status === "signed" ? e.by : "", e?.text ?? d.draft];
            }))}>CSV</button>
        </div>
      </header>
      {!fm && <p className="note small">Switch to Finance Manager (top right) to edit and sign off the commentary.</p>}
      <ul className="commentary">
        {drafts.map((d) => {
          const k = commentaryKey(year, d.key);
          const e = book[k];
          const status = e?.status ?? "draft";
          return (
            <li key={k} className={d.material ? "material" : undefined}>
              <div className="commentary-head" id={`cline-${d.key}`} tabIndex={-1}>
                <strong>{d.label}</strong>
                <span className={`tile-delta ${d.row.variance > 0 ? "bad" : "good"}`}>
                  {signedUsdM(d.row.variance)} ({d.row.variancePct === null ? "–" : pct(d.row.variancePct)}) on {usdM(d.row.budget)} budget
                </span>
                <span className={`badge ${status === "signed" ? "approved" : ""}`}>
                  {status === "signed" ? `Signed off by ${e!.by}` : status === "edited" ? "Edited, not signed off" : "Draft"}
                </span>
              </div>
              {editing === k ? (
                <form onSubmit={(ev) => { ev.preventDefault(); save(d, "edited", text); }}>
                  <label className="sr-only" htmlFor={`c-${d.key}`}>Commentary for {d.label}</label>
                  <textarea id={`c-${d.key}`} rows={4} autoFocus value={text} onChange={(ev) => setText(ev.target.value)} />
                  <div className="row-actions">
                    <button type="submit" className="ghost">Save draft</button>
                    <button type="button" className="primary" onClick={() => save(d, "signed", text)}>Save and sign off</button>
                    <button type="button" className="ghost" onClick={() => { setEditing(null); setFocusKey(d.key); }}>Cancel</button>
                  </div>
                </form>
              ) : (
                <>
                  <p>{e?.text ?? d.draft}</p>
                  <div className="row-actions">
                    {d.key !== "OTHER" && <button type="button" className="ghost" onClick={() => openDrill({ account: d.key })}>Drill down</button>}
                    {fm && status !== "signed" && (
                      <>
                        <button type="button" className="ghost" onClick={() => { setEditing(k); setText(e?.text ?? d.draft); }}>Edit</button>
                        <button type="button" className="primary" onClick={() => save(d, "signed", e?.text ?? d.draft)}>Sign off</button>
                      </>
                    )}
                    {fm && status === "signed" && <button type="button" className="ghost" onClick={() => reopen(d)}>Reopen</button>}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
