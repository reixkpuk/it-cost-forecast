/**
 * Demo helper: records FP&A approval of every above-tolerance key up to a month, given at a month-end close.
 * Existing approvals are kept; new ones are stamped with the close, so they only apply from that close on
 * and can never change a forecast version locked earlier.
 * Usage: npx tsx scripts/approve-closed-months.ts <up-to-period> [close]   (close defaults to the up-to period)
 */
import { join } from "node:path";
import { generate } from "../src/engine/generate";
import { keyOf, reconcileAsOf } from "../src/engine/reconcile";
import { LAST_ACTUAL } from "../src/engine/masterdata";
import { readCsv, writeCsv } from "../src/engine/csv";

const FILE = join(import.meta.dirname, "..", "config", "approved_reviews.csv");
const upTo = process.argv[2] ?? "2026-08";
const close = process.argv[3] ?? upTo;
const d = generate();
const fxAvg = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
const existing = readCsv(FILE);
const done = new Set(existing.map((r) => keyOf({ entity: r.entity!, account: r.account!, costCenter: r.cost_center!, period: r.period! })));
const { exceptions } = reconcileAsOf(d.sourceGl, d.portfolioGl, LAST_ACTUAL, {
  mapAccount: d.mapAccount, mapCostCenter: d.mapCostCenter, fxAverage: (c, p) => fxAvg.get(`${c}|${p}`)!,
});
const added = exceptions
  .filter((x) => x.issue === "above_tolerance" && x.status === "pending_review" && x.period <= upTo && !done.has(keyOf(x)))
  // A key is approved at its own month's close, or at `close` if that month was already closed.
  .map((x) => [x.entity, x.account, x.costCenter, x.period, x.period > close ? x.period : close, "FP&A", "Approved at month-end close"]);
const kept = existing.map((r) => [r.entity!, r.account!, r.cost_center!, r.period!, r.approved_close!, r.approved_by!, r.comment!]);
writeCsv(FILE, ["entity", "account", "cost_center", "period", "approved_close", "approved_by", "comment"], [...kept, ...added]);
console.log(`Kept ${kept.length} approvals, added ${added.length} for keys up to ${upTo}, given at the ${close} close`);
