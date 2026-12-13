import type { ReactNode } from "react";

export type Tone = "good" | "bad" | "neutral";

/** A stat tile: label, value, and an optional delta whose tone says whether the change is good. */
export function StatTile({ label, value, delta, direction, tone = "neutral", note }: {
  label: string;
  value: string;
  delta?: string;
  /** Direction of the change, shown as an arrow next to the delta. */
  direction?: "up" | "down";
  tone?: Tone;
  note?: ReactNode;
}) {
  const icon = direction === "up" ? "▲" : direction === "down" ? "▼" : "";
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {delta && (
        <div className={`tile-delta ${tone}`}>
          {icon && <span aria-hidden="true">{icon} </span>}
          {delta}
          {tone !== "neutral" && <span className="sr-only">{tone === "good" ? " (favorable)" : " (unfavorable)"}</span>}
        </div>
      )}
      {note && <div className="tile-note muted">{note}</div>}
    </div>
  );
}
