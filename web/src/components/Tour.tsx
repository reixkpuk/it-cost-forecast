import { useEffect, useRef } from "react";
import type { Page } from "../nav";

interface Step {
  page: Page;
  /** data-tour value of the element to show; empty for the page as a whole. */
  target: string;
  title: string;
  text: string;
}

/** The 2-minute demo path: the questions a CFO asks, in the order they ask them. */
export const TOUR: readonly Step[] = [
  { page: "summary", target: "headline", title: "Where will we land?", text: "Three numbers first: the full-year outlook with its backtested P10–P90 range, the gap to budget, and the gap left after the savings levers and the risks register." },
  { page: "summary", target: "gap", title: "How do we close the gap?", text: "The savings levers scenario and the expected risks and opportunities, set against the gap. Indicative, and stated as such." },
  { page: "summary", target: "commentary", title: "Why?", text: "Every material variance (above 5% and $0.25M) has commentary drafted from the engine's figures. Switch to Finance Manager to edit and sign it off." },
  { page: "drill", target: "heatmap", title: "Where exactly?", text: "The variance map shows IT function by account. Pick a cell and keep going down to portfolio and to the GL lines, so a question in a meeting is answered on the spot." },
  { page: "kpis", target: "kpis", title: "Are we efficient?", text: "Unit costs grouped by the decision they support: cost per employee for charges, people cost per FTE and contractor share for hiring, cloud and licence unit costs, and the capitalization effect." },
  { page: "scenarios", target: "", title: "What if?", text: "Scenarios run the same engine in the browser: compare Savings levers or Downside with the Base and read the EBITDA and EBIT bridge." },
  { page: "assistant", target: "", title: "Faster forecasting, with control", text: "The AI assistant turns plain guidance into forecast adjustments. Nothing lands until the Finance Manager approves it, and every decision is logged." },
];

export function Tour({ step, setStep, go }: { step: number; setStep: (s: number | null) => void; go: (p: Page) => void }) {
  const s = TOUR[step]!;
  const box = useRef<HTMLElement>(null);

  // Take focus when the tour opens; give it back to the tour button when it closes.
  useEffect(() => {
    box.current?.focus();
    return () => ((document.querySelector(".tour-btn") ?? document.getElementById("content")) as HTMLElement | null)?.focus();
  }, []);

  useEffect(() => {
    go(s.page);
    let el: Element | null = null;
    const t = setTimeout(() => {
      el = s.target ? document.querySelector(`[data-tour="${s.target}"]`) : null;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (el) {
        el.classList.add("tour-focus");
        el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
      } else {
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      }
    }, 80);
    return () => {
      clearTimeout(t);
      el?.classList.remove("tour-focus");
    };
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setStep(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const last = step === TOUR.length - 1;
  return (
    <aside ref={box} tabIndex={-1} className="tour" role="dialog" aria-modal="false" aria-labelledby="tour-title">
      <div className="tour-count muted small">Step {step + 1} of {TOUR.length}</div>
      <h3 id="tour-title">{s.title}</h3>
      <p>{s.text}</p>
      <div className="row-actions">
        <button type="button" className="ghost" onClick={() => setStep(null)}>Close</button>
        <span className="spacer" />
        <button type="button" className="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
        <button type="button" className="primary" onClick={() => setStep(last ? null : step + 1)}>{last ? "Finish" : "Next"}</button>
      </div>
    </aside>
  );
}
