import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export type Cell = string | number | boolean;

const escape = (v: Cell): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Write rows as RFC 4180 CSV with a header row. Rows are written in the order given. */
export function writeCsv(path: string, header: readonly string[], rows: readonly (readonly Cell[])[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const lines = [header.join(","), ...rows.map((r) => r.map(escape).join(","))];
  writeFileSync(path, lines.join("\n") + "\n", "utf8");
}

/** Minimal CSV reader for the small config files (no quoted commas). */
export function readCsv(path: string): Record<string, string>[] {
  if (!existsSync(path)) return [];
  const [head, ...rest] = readFileSync(path, "utf8").trim().split(/\r?\n/);
  if (!head) return [];
  const cols = head.split(",");
  return rest.filter(Boolean).map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
  });
}
