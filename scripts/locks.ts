/**
 * Locked forecast versions. Once a version is locked at a month-end close, its lines must never change.
 * config/locked_versions.csv stores a SHA-256 hash of each locked version's lines; the data build fails
 * if a rebuilt version no longer matches its hash.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readCsv, writeCsv } from "../src/engine/csv";
import { sum } from "../src/engine/money";
import type { ForecastLine } from "../src/engine/forecast";

export const LOCKS = join(import.meta.dirname, "..", "config", "locked_versions.csv");

export interface VersionLock {
  version: string;
  cutoff: string;
  lines: number;
  totalLc: number;
  sha256: string;
}

/** Hash of a version's lines in a canonical order, so the same content always gives the same hash. */
export function lockOf(version: string, cutoff: string, lines: readonly ForecastLine[]): VersionLock {
  const rows = lines
    .map((l) => [l.version, l.scenario, l.entity, l.account, l.costCenter, l.portfolioId, l.period, l.method, l.amountLc, l.amountUsd].join(","))
    .sort();
  const sha256 = createHash("sha256").update(rows.join("\n")).digest("hex");
  return { version, cutoff, lines: lines.length, totalLc: sum(lines.map((l) => l.amountLc)), sha256 };
}

export function readLocks(): Map<string, VersionLock> {
  if (!existsSync(LOCKS)) return new Map();
  return new Map(readCsv(LOCKS).map((r) => [r.version!, {
    version: r.version!, cutoff: r.cutoff!, lines: Number(r.lines), totalLc: Number(r.total_lc), sha256: r.sha256!,
  }]));
}

export function writeLocks(locks: readonly VersionLock[]) {
  writeCsv(LOCKS, ["version", "cutoff", "lines", "total_lc", "sha256"], locks.map((l) => [l.version, l.cutoff, l.lines, l.totalLc, l.sha256]));
}

/** Versions whose rebuilt content differs from the locked hash. */
export function brokenLocks(current: readonly VersionLock[], locked: ReadonlyMap<string, VersionLock>): string[] {
  return current.filter((c) => locked.has(c.version) && locked.get(c.version)!.sha256 !== c.sha256).map((c) => c.version);
}
