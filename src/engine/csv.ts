import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { parseCsv } from "./csvparse";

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

/** CSV reader (RFC 4180: quoted fields may hold commas, quotes and line breaks). */
export function readCsv(path: string): Record<string, string>[] {
  if (!existsSync(path)) return [];
  return parseCsv(readFileSync(path, "utf8"));
}

export { parseCsv };

