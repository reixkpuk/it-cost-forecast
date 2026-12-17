import { useState, type ReactNode } from "react";
import { downloadCsv } from "../format";

export interface TableView {
  header: string[];
  rows: (string | number)[][];
  /** Index of columns that hold numbers (right aligned). */
  numeric?: number[];
  csvName: string;
  /** Rows for the CSV file (plain numbers); defaults to rows. */
  csvRows?: (string | number)[][];
}

/** A chart with a title, a table view of the same numbers, and a CSV download. */
export function ChartCard({ title, subtitle, controls, table, children }: {
  title: string;
  subtitle?: ReactNode;
  controls?: ReactNode;
  table: TableView;
  children: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h3>{title}</h3>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
        <div className="card-actions">
          <button type="button" className="ghost" aria-pressed={showTable} onClick={() => setShowTable((s) => !s)}>
            {showTable ? "Chart" : "Table"}
          </button>
          <button type="button" className="ghost" onClick={() => downloadCsv(table.csvName, table.header, table.csvRows ?? table.rows)}>
            CSV
          </button>
        </div>
      </header>
      {controls && <div className="card-controls">{controls}</div>}
      {showTable ? <DataTable {...table} /> : children}
    </section>
  );
}

export function DataTable({ header, rows, numeric = [], caption, emphasize }: TableView & { caption?: string; emphasize?: (row: (string | number)[]) => boolean }) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
      <table>
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>{header.map((h, i) => <th key={i} className={numeric.includes(i) ? "num" : undefined} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={emphasize?.(r) ? "total" : undefined}>
              {r.map((v, j) => <td key={j} className={numeric.includes(j) ? "num" : undefined}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
