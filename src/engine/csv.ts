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

/** CSV reader (RFC 4180: quoted fields may hold commas, quotes and line breaks). */
export function readCsv(path: string): Record<string, string>[] {
  if (!existsSync(path)) return [];
  return parseCsv(readFileSync(path, "utf8"));
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  const [head, ...rest] = rows;
  if (!head) return [];
  return rest.map((cells) => Object.fromEntries(head.map((c, i) => [c, cells[i] ?? ""])));
}
