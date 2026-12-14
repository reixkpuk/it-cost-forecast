/**
 * Browser storage. Saved scenarios and the adjustment log live in this browser's IndexedDB only; nothing is
 * sent to a server. The Claude API key is kept in session storage (this tab only) and never in IndexedDB.
 */
import { createStore, del, get, set } from "idb-keyval";
import type { Driver, Scenario } from "../../src/engine/scenarios";

const db = createStore("it-cost-forecast", "app");

export type Role = "CFO" | "Finance Manager" | "FP&A analyst" | "Business unit head";
export const ROLES: readonly { role: Role; can: string }[] = [
  { role: "CFO", can: "Reads every page." },
  { role: "Finance Manager", can: "Approves or rejects the AI assistant's adjustments, and edits and signs off the variance commentary." },
  { role: "FP&A analyst", can: "Builds and saves scenarios, and asks the AI assistant." },
  { role: "Business unit head", can: "Reads every page." },
];
export const canEditScenarios = (r: Role) => r === "FP&A analyst";
export const canAsk = (r: Role) => r === "FP&A analyst" || r === "Finance Manager";
export const canApprove = (r: Role) => r === "Finance Manager";

export interface LogEntry {
  id: string;
  /** ISO timestamp. */
  at: string;
  guidance: string;
  /** Who answered: a model id, or "prepared answer" in demo mode. */
  source: string;
  driver: Driver;
  description: string;
  reason: string;
  /** FY2027 EBITDA effect of this adjustment alone, in USD cents (positive = profit up). */
  ebitdaEffect2027: number;
  decision: "approved" | "rejected";
  decidedBy: Role;
}

async function read<T>(key: string, fallback: T): Promise<T> {
  try {
    return ((await get(key, db)) as T | undefined) ?? fallback;
  } catch {
    return fallback;
  }
}

async function write(key: string, value: unknown): Promise<void> {
  try {
    await set(key, value, db);
  } catch {
    // Private windows may block IndexedDB; the app then keeps the data for this visit only.
  }
}

export const loadScenarios = () => read<Scenario[]>("scenarios", []);
export const saveScenarios = (s: Scenario[]) => write("scenarios", s);
export const loadLog = () => read<LogEntry[]>("log", []);
export const saveLog = (l: LogEntry[]) => write("log", l);
export const loadRole = () => read<Role>("role", "CFO");
export const saveRole = (r: Role) => write("role", r);

/** Variance commentary the Finance Manager edited or signed off, keyed by version|year|line. */
export interface CommentaryEntry {
  text: string;
  status: "edited" | "signed";
  by: Role;
  /** ISO timestamp of the last change. */
  at: string;
}
export type CommentaryBook = Record<string, CommentaryEntry>;
export const canSignOff = (r: Role) => r === "Finance Manager";
export const loadCommentary = () => read<CommentaryBook>("commentary", {});
export const saveCommentary = (c: CommentaryBook) => write("commentary", c);

export async function resetDemo(): Promise<void> {
  try {
    await Promise.all([del("scenarios", db), del("log", db), del("commentary", db)]);
  } catch {
    // nothing stored
  }
}

const KEY = "anthropic-api-key";
export const sessionKey = {
  get: () => sessionStorage.getItem(KEY) ?? "",
  set: (k: string) => sessionStorage.setItem(KEY, k),
  clear: () => sessionStorage.removeItem(KEY),
};
