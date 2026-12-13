/**
 * The model of record as of the latest close, built from the generated data and FP&A's configuration files.
 * Pure TypeScript (no Node APIs), so the data build and the web app compute exactly the same numbers.
 */
import { parseCsv } from "./csvparse";
import { generate, type GeneratedData } from "./generate";
import { keyOf, reconcileAsOf, type ReconcileOptions, type ReconcileResult } from "./reconcile";
import { timeTracking } from "./assets";
import { DEFAULT_METHODS, forecastGross, type GrossForecast, type Method, type VersionInput } from "./forecast";
import { runScenario, type ScenarioResult } from "./scenarios";
import { parseRisks, riskMonths, type RiskItem, type RiskMonth } from "./risks";
import { LAST_ACTUAL } from "./masterdata";
import type { Period } from "./period";

export interface ModelConfig {
  /** config/approved_reviews.csv */
  approvalsCsv: string;
  /** config/forecast_methods.csv */
  methodsCsv: string;
  /** config/risks_opportunities.csv */
  risksCsv: string;
}

/** FP&A approvals given by a close (approved_close on or before the cutoff), as reconciliation keys. */
export function approvalsAsOf(rows: readonly Record<string, string>[], cutoff: Period): Set<string> {
  return new Set(rows.filter((r) => r.approved_close! <= cutoff)
    .map((r) => keyOf({ entity: r.entity!, account: r.account!, costCenter: r.cost_center!, period: r.period! })));
}

/** Forecast method per account as of a cutoff: the latest row whose effective_from is on or before it. */
export function methodsAsOf(rows: readonly Record<string, string>[], cutoff: Period): Record<string, Method> {
  const sorted = [...rows].sort((a, b) => a.effective_from!.localeCompare(b.effective_from!));
  return { ...DEFAULT_METHODS, ...Object.fromEntries(sorted.filter((r) => r.effective_from! <= cutoff).map((r) => [r.account!, r.method as Method])) };
}

export function reconcileOptions(d: GeneratedData, approvalRows: readonly Record<string, string>[], cutoff: Period): ReconcileOptions {
  const fxAvg = new Map(d.fx.map((r) => [`${r.currency}|${r.period}`, r.averageRate]));
  return {
    mapAccount: d.mapAccount,
    mapCostCenter: d.mapCostCenter,
    fxAverage: (c, p) => fxAvg.get(`${c}|${p}`)!,
    approvals: approvalsAsOf(approvalRows, cutoff),
  };
}

export interface Model {
  data: GeneratedData;
  /** Published actuals: the reconciliation as of the latest close. */
  reconciliation: ReconcileResult;
  methods: Record<string, Method>;
  /** Input of the version of record (cutoff = last actual month). */
  input: VersionInput;
  gross: GrossForecast;
  /** The forecast of record as the Base scenario. */
  base: ScenarioResult;
  risks: RiskItem[];
  riskMonths: RiskMonth[];
}

export function loadModel(config: ModelConfig): Model {
  const data = generate();
  const approvalRows = parseCsv(config.approvalsCsv);
  const reconciliation = reconcileAsOf(data.sourceGl, data.portfolioGl, LAST_ACTUAL, reconcileOptions(data, approvalRows, LAST_ACTUAL));
  const methods = methodsAsOf(parseCsv(config.methodsCsv), LAST_ACTUAL);
  const input: VersionInput = {
    cutoff: LAST_ACTUAL, sourceGl: data.sourceGl, drivers: data.drivers, hardware: data.hardware, tracking: timeTracking(),
    allocated: reconciliation.allocated, fxAverage: data.fxAverage, fxClosing: data.fxClosing, methods,
  };
  const gross = forecastGross(input);
  const base = runScenario(input, gross, { id: "Base", name: "Base", description: "The forecast of record: the chosen methods, with no overlays.", drivers: [] });
  const risks = parseRisks(parseCsv(config.risksCsv), LAST_ACTUAL);
  return { data, reconciliation, methods, input, gross, base, risks, riskMonths: riskMonths(risks) };
}
