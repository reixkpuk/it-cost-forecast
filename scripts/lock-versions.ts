/**
 * Locks the forecast versions: records a SHA-256 hash of each version's lines in config/locked_versions.csv.
 * After this, `npm run build:data` fails if a locked version changes. Re-lock only for a deliberate,
 * explained change (for example a corrected generator), and say why in the commit message.
 * Usage: npm run lock:versions
 */
import { build } from "./build-data";
import { readLocks, writeLocks, LOCKS } from "./locks";

const { locks } = build();
const before = readLocks();
writeLocks(locks);
for (const l of locks) {
  const prev = before.get(l.version);
  const state = !prev ? "locked" : prev.sha256 === l.sha256 ? "unchanged" : "RE-LOCKED (content changed)";
  console.log(`${l.version}: ${l.lines} lines, ${state}`);
}
console.log(`Written ${LOCKS}`);
