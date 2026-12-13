import type { Cents } from "./money";
import type { Period } from "./period";

/** One line of the source General Ledger: the source of truth. Amounts in local currency. */
export interface SourceLine {
  entity: string;
  currency: string;
  account: string;
  costCenter: string;
  period: Period;
  amountLc: Cents;
}

/** One line of the portfolio General Ledger. Codes may differ from the source GL until mapped. */
export interface PortfolioLine extends SourceLine {
  portfolioId: string;
}

export type AllocationRule =
  | "proportional"
  | "historical_split"
  | "unallocated"
  | "opposite_sign"
  | "near_cancel"
  | "pending_review";

export type AllocationStatus = "auto" | "approved" | "pending_review" | "not_allocated";

export interface AllocatedLine {
  entity: string;
  currency: string;
  account: string;
  costCenter: string;
  portfolioId: string;
  period: Period;
  originalLc: Cents;
  allocatedVarianceLc: Cents;
  finalLc: Cents;
  finalUsd: Cents;
  rule: AllocationRule;
  status: AllocationStatus;
}

export type ExceptionIssue =
  | "above_tolerance"
  | "no_portfolio_lines"
  | "timing_moved"
  | "removed_no_source"
  | "opposite_sign"
  | "near_cancel"
  | "unmapped_code";

export interface ReconException {
  entity: string;
  account: string;
  costCenter: string;
  period: Period;
  issue: ExceptionIssue;
  sourceLc: Cents;
  portfolioLc: Cents;
  varianceLc: Cents;
  varianceUsd: Cents;
  status: AllocationStatus | "info";
  note: string;
}

export interface ControlTotal {
  entity: string;
  period: Period;
  sourceUsd: Cents;
  allocatedUsd: Cents;
  differenceUsd: Cents;
}
