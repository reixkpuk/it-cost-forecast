/**
 * Demo mode: prepared answers to the example instructions, so visitors see the assistant without an API key.
 * They are written in the exact format Claude returns in live mode, and pass the same checks.
 */
import type { Proposal } from "./adjustments";

const empty = {
  entity: null, it_function: null, account: null, portfolio_id: null, currency: null,
  period_from: null, period_to: null, percent: null, amount_usd: null, count: null, months: null,
};

export const DEMO_PROMPTS: readonly { prompt: string; answer: Proposal }[] = [
  {
    prompt: "We hire 4 developers in Poland in Q2 2027, start dates spread across the quarter.",
    answer: {
      adjustments: [
        { ...empty, kind: "hires", entity: "PL01", it_function: "APP", count: 4, period_from: "2027-04", period_to: "2027-06", reason: "4 developers hired in Poland in Q2 2027" },
      ],
      clarification: null,
    },
  },
  {
    prompt: "Cloud hosting +10% from April 2027 because of the new analytics workload.",
    answer: {
      adjustments: [
        { ...empty, kind: "cloud_usage", percent: 10, period_from: "2027-04", reason: "New analytics workload" },
      ],
      clarification: null,
    },
  },
  {
    prompt: "The HR system go-live moves from March to June 2027.",
    answer: {
      adjustments: [
        { ...empty, kind: "go_live_shift", portfolio_id: "CTB-HRS", months: 3, reason: "HR system go-live moves from March to June 2027" },
      ],
      clarification: null,
    },
  },
  {
    prompt: "Contractors in the US are cut by 20% from July 2027, except in security.",
    answer: {
      adjustments: ["INF", "APP", "DAT", "PMO"].map((fn) => ({
        ...empty, kind: "overlay" as const, account: "6200", entity: "US01", it_function: fn, percent: -20, period_from: "2027-07",
        reason: "US contractors cut by 20% from July 2027, security excluded",
      })),
      clarification: null,
    },
  },
  {
    prompt: "Travel is frozen for H2.",
    answer: {
      adjustments: [],
      clarification: "The IT cost forecast has no travel account, so there is nothing to adjust. Which IT account or function should the freeze apply to?",
    },
  },
];
