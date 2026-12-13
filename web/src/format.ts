/** Number formats for the web app. Money in the engine is integer cents. */
import type { Cents } from "../../src/engine/money";
import type { Period } from "../../src/engine/period";

const MINUS = "−";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** $335.2M */
export function usdM(c: Cents, digits = 1): string {
  const m = c / 100 / 1e6;
  const s = Math.abs(m).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${m < 0 && Number(s) !== 0 ? MINUS : ""}$${s}M`;
}

/** +$4.9M / −$10.0M; zero prints as $0.0M. */
export function signedUsdM(c: Cents, digits = 1): string {
  const s = usdM(Math.abs(c), digits);
  if (Number(s.replace(/[^0-9.]/g, "")) === 0) return s;
  return `${c > 0 ? "+" : MINUS}${s}`;
}

/** $1,234,567 */
export function usd(c: Cents): string {
  const v = Math.round(c / 100);
  return `${v < 0 ? MINUS : ""}$${Math.abs(v).toLocaleString("en-US")}`;
}

export function pct(x: number, digits = 1): string {
  const s = Math.abs(x * 100).toFixed(digits);
  return `${x > 0 ? "+" : x < 0 && Number(s) !== 0 ? MINUS : ""}${s}%`;
}

/** 2026-11 -> Nov 2026 */
export function monthLabel(p: Period): string {
  return `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
}

/** Plain number in USD millions for CSV files and table views (2 decimals). */
export const millions = (c: Cents) => (c / 100 / 1e6).toFixed(2);

export function downloadCsv(filename: string, header: string[], rows: (string | number)[][]): void {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
