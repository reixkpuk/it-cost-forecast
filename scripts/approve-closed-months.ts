/**
 * Demo helper: records FP&A approval of every above-tolerance key up to a closing month,
 * so the demo shows a realistic picture: closed months fully allocated, recent months still under review.
 * Usage: npx tsx scripts/approve-closed-months.ts 2026-08
 */
import { join } from "node:path";
import { generate } from "../src/engine/generate";
import { reconcileAsOf } from "../src/engine/reconcile";
import { LAST_ACTUAL } from "../src/engine/masterdata";
import { writeCsv } from "../src/engine/csv";

const upTo = process.argv[2] ?? "2026-08";
const d = generate();
const fxAvg = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
const { exceptions } = reconcileAsOf(d.sourceGl, d.portfolioGl, LAST_ACTUAL, {
  mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: (c, p) => fxAvg.get(`${c}|${p}`)!,
});
const rows = exceptions
  .filter((x) => x.issue === "above_tolerance" && x.status === "pending_review" && x.period <= upTo)
  .map((x) => [x.entity, x.account, x.costCenter, x.period, "FP&A", "Approved at month-end close"]);
writeCsv(join(import.meta.dirname, "..", "config", "approved_reviews.csv"),
  ["entity", "account", "cost_center", "period", "approved_by", "comment"], rows);
console.log(`Approved ${rows.length} keys up to ${upTo}`);
