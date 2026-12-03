import type { CheckResult, MarketSnapshot } from "@checkify/core";

export interface CohortEntry {
  mint: string;
  cohortAt: string;
  sizeUsd: number;
  entryPriceUsd: number | null;
  topPool: string | null;
  stratum: string;
  snapshot: MarketSnapshot;
  result: CheckResult;
}

export type OutcomeLabel = "bad" | "ok" | "unknown";

export interface OutcomeLabelRecord {
  mint: string;
  cohortAt: string;
  labelledAt: string;
  label: OutcomeLabel;
  maxDrawdownPct: number | null;
  roundTripLossPct: number | null;
  liquidityChangePct: number | null;
  reasons: string[];
}
