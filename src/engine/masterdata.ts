/**
 * Master data for the imagined company Example Inc: a global group with about 20,000 employees.
 * All names and numbers are invented for this portfolio project.
 */
import type { Period } from "./period";

export const COMPANY = "Example Inc";
export const REPORTING_CURRENCY = "USD";
export const EMPLOYEES_START = 20_000;

/** Calendar: 36 months of actuals, then a 13-month forecast horizon (used from phase 3). */
export const FIRST_ACTUAL: Period = "2023-12";
export const LAST_ACTUAL: Period = "2026-11";
export const LAST_FORECAST: Period = "2027-12";
export const BUDGET_YEARS = [2024, 2025, 2026, 2027] as const;

export interface Entity {
  id: string;
  name: string;
  country: string;
  region: string;
  currency: string;
  /** Share of the group's employees. */
  employeeShare: number;
  /** Share of the group's IT FTEs. */
  itFteShare: number;
  /** Fully loaded IT cost per FTE per year, in USD. */
  costPerFteUsd: number;
  /** Annual salary increase, applied every April. */
  salaryIncrease: number;
  /** Contractor day-rate proxy: cost per contractor per month, in USD. */
  contractorMonthlyUsd: number;
  /** Share of group cloud consumption billed to this entity. */
  cloudShare: number;
}

export const ENTITIES: readonly Entity[] = [
  { id: "US01", name: "Example Inc USA", country: "United States", region: "North America", currency: "USD", employeeShare: 0.35, itFteShare: 0.3, costPerFteUsd: 150_000, salaryIncrease: 0.035, contractorMonthlyUsd: 18_000, cloudShare: 0.55 },
  { id: "UK01", name: "Example Inc UK", country: "United Kingdom", region: "Europe", currency: "GBP", employeeShare: 0.1, itFteShare: 0.08, costPerFteUsd: 120_000, salaryIncrease: 0.04, contractorMonthlyUsd: 15_000, cloudShare: 0.05 },
  { id: "DE01", name: "Example Inc Germany", country: "Germany", region: "Europe", currency: "EUR", employeeShare: 0.12, itFteShare: 0.1, costPerFteUsd: 125_000, salaryIncrease: 0.03, contractorMonthlyUsd: 15_000, cloudShare: 0.15 },
  { id: "PL01", name: "Example Inc Poland", country: "Poland", region: "Europe", currency: "PLN", employeeShare: 0.13, itFteShare: 0.2, costPerFteUsd: 60_000, salaryIncrease: 0.07, contractorMonthlyUsd: 8_000, cloudShare: 0.05 },
  { id: "IN01", name: "Example Inc India", country: "India", region: "Asia-Pacific", currency: "INR", employeeShare: 0.22, itFteShare: 0.25, costPerFteUsd: 35_000, salaryIncrease: 0.09, contractorMonthlyUsd: 4_000, cloudShare: 0.15 },
  { id: "JP01", name: "Example Inc Japan", country: "Japan", region: "Asia-Pacific", currency: "JPY", employeeShare: 0.08, itFteShare: 0.07, costPerFteUsd: 110_000, salaryIncrease: 0.02, contractorMonthlyUsd: 13_000, cloudShare: 0.05 },
];

/** Local currency per 1 USD at the start of the data (Nov 2023), before the random walk. */
export const FX_START: Record<string, number> = { USD: 1, GBP: 0.79, EUR: 0.92, PLN: 4.0, INR: 83.2, JPY: 142 };

export interface ItFunction {
  code: string;
  name: string;
  /** Share of IT FTEs in this function. */
  fteShare: number;
  /** Share of contractors in this function. */
  contractorShare: number;
}

export const IT_FUNCTIONS: readonly ItFunction[] = [
  { code: "INF", name: "Infrastructure and Cloud", fteShare: 0.22, contractorShare: 0.15 },
  { code: "APP", name: "Business Applications", fteShare: 0.32, contractorShare: 0.45 },
  { code: "DAT", name: "Data and Analytics", fteShare: 0.14, contractorShare: 0.2 },
  { code: "SEC", name: "Cyber Security", fteShare: 0.1, contractorShare: 0.1 },
  { code: "EUS", name: "End User Services", fteShare: 0.16, contractorShare: 0 },
  { code: "PMO", name: "IT Strategy and PMO", fteShare: 0.06, contractorShare: 0.1 },
];

export const costCenterCode = (entity: string, fn: string) => `${entity}-${fn}`;

export type AccountKind = "payroll" | "oncost" | "contractors" | "licences" | "saas" | "cloud" | "flat" | "depreciation";

export interface Account {
  code: string;
  name: string;
  group: string;
  kind: AccountKind;
  /** Forecast route used from phase 3. */
  forecastRoute: "schedule" | "driver" | "statistical";
  capitalizable: boolean;
  /** Code the portfolio GL uses for this account (legacy codes need mapping). */
  portfolioCode: string;
  /** Split of the account across IT functions. Payroll-type accounts follow FTEs instead. */
  functionSplit?: Partial<Record<string, number>>;
  /** Group-wide monthly amount in USD at the start, for "flat" accounts. */
  baseMonthlyUsd?: number;
  /** Annual growth for "flat" accounts. */
  annualGrowth?: number;
  /** Budget set this much above (+) or below (-) the true run rate, to create realistic budget gaps. */
  budgetBias: number;
}

export const ACCOUNTS: readonly Account[] = [
  { code: "6100", name: "IT salaries", group: "People", kind: "payroll", forecastRoute: "driver", capitalizable: true, portfolioCode: "6100", budgetBias: 0.01 },
  { code: "6110", name: "IT payroll on-costs", group: "People", kind: "oncost", forecastRoute: "driver", capitalizable: true, portfolioCode: "6110", budgetBias: 0.01 },
  { code: "6200", name: "IT contractors", group: "People", kind: "contractors", forecastRoute: "statistical", capitalizable: true, portfolioCode: "6200", budgetBias: -0.1 },
  { code: "6300", name: "Software licences", group: "Software", kind: "licences", forecastRoute: "driver", capitalizable: false, portfolioCode: "6301", functionSplit: { EUS: 0.5, APP: 0.3, SEC: 0.2 }, budgetBias: 0.03 },
  { code: "6310", name: "SaaS subscriptions", group: "Software", kind: "saas", forecastRoute: "statistical", capitalizable: false, portfolioCode: "6310", functionSplit: { APP: 0.6, DAT: 0.3, PMO: 0.1 }, budgetBias: -0.05 },
  { code: "6400", name: "Cloud hosting", group: "Infrastructure", kind: "cloud", forecastRoute: "driver", capitalizable: false, portfolioCode: "6401", functionSplit: { INF: 0.6, DAT: 0.35, APP: 0.05 }, budgetBias: -0.08 },
  { code: "6500", name: "Telecom and network", group: "Infrastructure", kind: "flat", forecastRoute: "statistical", capitalizable: false, portfolioCode: "6500", functionSplit: { INF: 0.7, EUS: 0.3 }, baseMonthlyUsd: 400_000, annualGrowth: 0.01, budgetBias: 0.02 },
  { code: "6600", name: "Hardware maintenance", group: "Infrastructure", kind: "flat", forecastRoute: "statistical", capitalizable: false, portfolioCode: "6600", functionSplit: { INF: 0.8, EUS: 0.2 }, baseMonthlyUsd: 300_000, annualGrowth: 0.02, budgetBias: 0.0 },
  { code: "6700", name: "External IT services", group: "Services", kind: "flat", forecastRoute: "statistical", capitalizable: true, portfolioCode: "6700", functionSplit: { APP: 0.4, INF: 0.3, SEC: 0.2, PMO: 0.1 }, baseMonthlyUsd: 900_000, annualGrowth: 0.05, budgetBias: -0.04 },
  { code: "6800", name: "Hardware depreciation", group: "Depreciation and amortization", kind: "depreciation", forecastRoute: "schedule", capitalizable: false, portfolioCode: "6800", functionSplit: { INF: 0.7, EUS: 0.3 }, budgetBias: 0.0 },
];

export type PortfolioType = "RTB" | "CTB" | "Product";

export interface Portfolio {
  id: string;
  name: string;
  type: PortfolioType;
  owner: string;
  /** Internally generated computer software project (capitalized from phase 2). */
  igcs: boolean;
  /** Active window; outside it the portfolio receives no new cost. */
  activeFrom: Period;
  activeTo?: Period;
  /** IGCS only: first month all six IAS 38.57 criteria are met (development phase starts). */
  devStart?: Period;
  /** IGCS only: month the software is available for use (IAS 38.97); capitalization stops, amortization starts. */
  availableForUse?: Period;
  /** IGCS only: useful life in months. */
  usefulLifeMonths?: number;
  /** IGCS only: development cost capitalized before the data starts (Dec 2023), in USD. */
  openingCapitalizedUsd?: number;
  /** IGCS only: average share of development-phase hours in time tracking. */
  devTimeShare?: number;
  /** Allocation key used for showback to business units (phase 2). */
  allocationKey: "headcount" | "users" | "tickets" | "cloud_tags" | "revenue";
  note: string;
}

export const PORTFOLIOS: readonly Portfolio[] = [
  { id: "RTB-ERP", name: "ERP Platform", type: "RTB", owner: "Head of Business Applications", igcs: false, activeFrom: "2020-01", allocationKey: "users", note: "Run and support of the group ERP" },
  { id: "RTB-NET", name: "Network and Data Centers", type: "RTB", owner: "Head of Infrastructure", igcs: false, activeFrom: "2020-01", allocationKey: "headcount", note: "WAN, LAN, data centers and hosting" },
  { id: "RTB-SDK", name: "Service Desk", type: "RTB", owner: "Head of End User Services", igcs: false, activeFrom: "2020-01", allocationKey: "tickets", note: "First and second line support" },
  { id: "RTB-WPL", name: "Workplace Devices", type: "RTB", owner: "Head of End User Services", igcs: false, activeFrom: "2020-01", allocationKey: "headcount", note: "Laptops, phones and collaboration tools" },
  { id: "RTB-SOC", name: "Security Operations", type: "RTB", owner: "CISO", igcs: false, activeFrom: "2020-01", allocationKey: "headcount", note: "24/7 security monitoring" },
  { id: "CTB-CPR", name: "Customer Portal Rebuild", type: "CTB", owner: "Head of Digital", igcs: true, activeFrom: "2024-03", devStart: "2024-07", availableForUse: "2026-07", usefulLifeMonths: 36, devTimeShare: 0.7, allocationKey: "revenue", note: "In-house build of the new customer portal" },
  { id: "CTB-HRS", name: "HR System Replacement", type: "CTB", owner: "CHRO", igcs: true, activeFrom: "2025-01", devStart: "2025-04", availableForUse: "2027-03", usefulLifeMonths: 60, devTimeShare: 0.65, allocationKey: "headcount", note: "Custom HR platform replacing three legacy systems" },
  { id: "CTB-DPL", name: "Data Platform", type: "CTB", owner: "Chief Data Officer", igcs: false, activeFrom: "2023-10", allocationKey: "users", note: "SaaS data platform; configuration is expensed (IFRIC, April 2021)" },
  { id: "CTB-AIP", name: "AI Pilot", type: "CTB", owner: "Chief Data Officer", igcs: false, activeFrom: "2025-09", allocationKey: "users", note: "Pilot of AI assistants; SaaS configuration, expensed" },
  { id: "CTB-ZTR", name: "Zero Trust Program", type: "CTB", owner: "CISO", igcs: false, activeFrom: "2024-06", activeTo: "2026-12", allocationKey: "headcount", note: "Security architecture program, mostly third-party tools" },
  { id: "PRD-MOB", name: "Mobile App", type: "Product", owner: "Head of Digital", igcs: true, activeFrom: "2023-01", devStart: "2023-06", availableForUse: "2025-04", usefulLifeMonths: 36, openingCapitalizedUsd: 3_500_000, devTimeShare: 0.75, allocationKey: "revenue", note: "Customer mobile app, built in-house" },
  { id: "PRD-API", name: "Partner API", type: "Product", owner: "Head of Digital", igcs: true, activeFrom: "2023-06", devStart: "2023-09", availableForUse: "2025-10", usefulLifeMonths: 36, openingCapitalizedUsd: 1_800_000, devTimeShare: 0.7, allocationKey: "revenue", note: "API platform for partners, built in-house" },
  { id: "UNALLOC", name: "Unallocated", type: "RTB", owner: "FP&A", igcs: false, activeFrom: "2020-01", allocationKey: "headcount", note: "Variance not yet allocated to a portfolio" },
];

/** How each IT function's cost is split across portfolios (before active windows are applied). */
export const FUNCTION_PORTFOLIO_SPLIT: Record<string, Record<string, number>> = {
  INF: { "RTB-NET": 0.55, "RTB-ERP": 0.15, "CTB-DPL": 0.1, "CTB-ZTR": 0.1, "PRD-API": 0.1 },
  APP: { "RTB-ERP": 0.3, "CTB-CPR": 0.2, "CTB-HRS": 0.15, "PRD-MOB": 0.2, "PRD-API": 0.15 },
  DAT: { "CTB-DPL": 0.5, "CTB-AIP": 0.2, "RTB-ERP": 0.15, "PRD-MOB": 0.15 },
  SEC: { "RTB-SOC": 0.6, "CTB-ZTR": 0.4 },
  EUS: { "RTB-WPL": 0.5, "RTB-SDK": 0.5 },
  PMO: { "CTB-CPR": 0.25, "CTB-HRS": 0.25, "CTB-DPL": 0.2, "CTB-AIP": 0.15, "CTB-ZTR": 0.15 },
};

/** The German entity still uses legacy cost center codes in the portfolio GL. */
export const LEGACY_COST_CENTERS: Record<string, string> = {
  "DE01-INF": "DE-INFRA",
  "DE01-APP": "DE-APPS",
  "DE01-DAT": "DE-DATA",
  "DE01-SEC": "DE-SECU",
  "DE01-EUS": "DE-WORK",
  "DE01-PMO": "DE-PMO",
};

/**
 * Accounts the capitalization engine posts (phase 2). They are not in the source GL:
 * the engine derives them from the reconciled actuals and the asset register.
 */
export const ENGINE_ACCOUNTS = [
  { code: "6900", name: "Capitalized own work (IGCS)", group: "Capitalization", forecastRoute: "schedule", capitalizable: false },
  { code: "6810", name: "IGCS amortization", group: "Depreciation and amortization", forecastRoute: "schedule", capitalizable: false },
  { code: "6820", name: "IGCS impairment", group: "Depreciation and amortization", forecastRoute: "schedule", capitalizable: false },
] as const;

/**
 * Share of each capitalizable account that counts as development cost, on top of the time-tracking share.
 * Payroll, on-costs (IAS 38.66) and contractors follow time tracking fully; external services are
 * capitalized only for the part invoiced as development work.
 */
export const CAPITALIZABLE_FACTOR: Record<string, number> = { "6100": 1, "6110": 1, "6200": 1, "6700": 0.6 };

/**
 * IGCS pipeline: next development phases of in-house software, approved by the IT investment board.
 * Each phase capitalizes development-phase cost of its source portfolio from devStart until it is
 * available for use (IAS 38.57 and 38.97), then amortizes as its own asset. The forecast includes a
 * phase only in versions whose cutoff is on or after the close at which it was approved, so locked
 * versions from before the approval do not change.
 */
export interface IgcsPipelineProject {
  id: string;
  sourcePortfolioId: string;
  name: string;
  devStart: Period;
  availableForUse: Period;
  usefulLifeMonths: number;
  /** Planned share of the portfolio's development hours that meets IAS 38.57. */
  devTimeShare: number;
  approvedClose: Period;
}

export const IGCS_PIPELINE: readonly IgcsPipelineProject[] = [
  { id: "CTB-CPR2", sourcePortfolioId: "CTB-CPR", name: "Customer Portal release 2", devStart: "2027-01", availableForUse: "2028-01", usefulLifeMonths: 36, devTimeShare: 0.4, approvedClose: "2026-11" },
  { id: "PRD-MOB2", sourcePortfolioId: "PRD-MOB", name: "Mobile App 2.0", devStart: "2027-04", availableForUse: "2028-01", usefulLifeMonths: 36, devTimeShare: 0.45, approvedClose: "2026-11" },
  { id: "CTB-HRS2", sourcePortfolioId: "CTB-HRS", name: "HR analytics module", devStart: "2027-04", availableForUse: "2028-01", usefulLifeMonths: 60, devTimeShare: 0.3, approvedClose: "2026-11" },
];

/** Manual impairments (IAS 36): asset portfolio, month, share of net book value written off. */
export const IMPAIRMENTS: readonly { portfolioId: string; period: Period; share: number; reason: string }[] = [
  { portfolioId: "PRD-API", period: "2026-10", share: 0.3, reason: "Partner program scaled back; lower expected usage" },
];

/** Hardware refresh: capex every January per entity, depreciated straight line over 36 months. */
export const HARDWARE = {
  firstVintage: 2021,
  /** Group capex in USD for the 2024 refresh; other years grow 3% a year. */
  capexUsd2024: 13_600_000,
  growth: 0.03,
  lifeMonths: 36,
  functionSplit: { INF: 0.7, EUS: 0.3 } as Record<string, number>,
};

export interface BusinessUnit {
  id: string;
  name: string;
  /** Shares of each allocation key. Every key sums to 1 across business units. */
  keys: Record<"headcount" | "users" | "tickets" | "cloud_tags" | "revenue", number>;
}

/** The consumers of IT: Example Inc's business units. */
export const BUSINESS_UNITS: readonly BusinessUnit[] = [
  { id: "BU-SAL", name: "Sales and Marketing", keys: { headcount: 0.22, users: 0.2, tickets: 0.18, cloud_tags: 0.15, revenue: 0.4 } },
  { id: "BU-OPS", name: "Operations", keys: { headcount: 0.35, users: 0.3, tickets: 0.3, cloud_tags: 0.2, revenue: 0.3 } },
  { id: "BU-CSV", name: "Customer Service", keys: { headcount: 0.18, users: 0.15, tickets: 0.25, cloud_tags: 0.1, revenue: 0.15 } },
  { id: "BU-RND", name: "Research and Development", keys: { headcount: 0.1, users: 0.1, tickets: 0.08, cloud_tags: 0.4, revenue: 0.1 } },
  { id: "BU-FIN", name: "Finance", keys: { headcount: 0.05, users: 0.12, tickets: 0.07, cloud_tags: 0.05, revenue: 0.02 } },
  { id: "BU-HRL", name: "HR and Legal", keys: { headcount: 0.04, users: 0.08, tickets: 0.07, cloud_tags: 0.05, revenue: 0.02 } },
  { id: "BU-COR", name: "Corporate Functions", keys: { headcount: 0.06, users: 0.05, tickets: 0.05, cloud_tags: 0.05, revenue: 0.01 } },
];
