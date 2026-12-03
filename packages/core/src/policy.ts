import type { Policy } from "./types.ts";

export const defaultPolicy: Policy = {
  version: "2026-12-03",
  volumeConcentrationTop5Pct: { pass: 40, fail: 70 },
  roundTripVolumePct: { pass: 10, fail: 30 },
  sizeClusterPct: { pass: 25, fail: 50 },
  turnoverRatio: { pass: 10, fail: 50 },
  poolDivergencePct: { pass: 3, fail: 10 },
  holderTop10Pct: { pass: 50, fail: 80 },
  minReserveUsd: 50_000,
  minReserveSizeMultiple: 20,
  failReserveSizeMultiple: 5,
  minAgeHours: 24,
  minVerdictAgeHours: 1,
  minTrades: 200,
  minSpanMinutes: 120,
  minWallets: 100,
  exitLossPct1x: { pass: 5, fail: 15 },
  exitLossPct3x: 10,
  contextOnlySignals: ["volume_concentration", "round_trip_wallets"],
  divergenceMinPoolShare: 0.01,
  divergenceExcludedDexes: ["pump-fun"],
};
