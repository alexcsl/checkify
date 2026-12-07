import type { CheckResult, Verdict } from "@checkify/core";
import { MINT_PATTERN } from "./check.ts";
import { nullableDollarsBack, nullablePct } from "./money.ts";
import type { Repo } from "./repo.ts";

export const HISTORY_WINDOW_DAYS = 7;
export const HISTORY_MAX_POINTS = 96;
export const HISTORY_CACHE_TTL_MS = 5 * 60_000;

export interface HistoryPoint {
  checkedAt: string;
  sizeUsd: number;
  verdict: Verdict | null;
  source: "check" | "quote";
  exitLossPct: number | null;
  exitOutUsd: number | null;
}

export interface HistoryResponse {
  mint: string;
  asOf: string;
  windowDays: number;
  points: HistoryPoint[];
}

export type HistoryOutcome =
  | { status: "ok"; cached: boolean; body: HistoryResponse }
  | { status: "invalid"; error: string };

export async function performHistory(repo: Repo, nowMs: number, rawMint: string | undefined): Promise<HistoryOutcome> {
  const mint = (rawMint ?? "").trim();
  if (!MINT_PATTERN.test(mint)) return { status: "invalid", error: "mint must be a base58 Solana address" };
  const key = `history:${mint}`;
  const hit = await repo.getCachedResponse(key, nowMs);
  if (hit) return { status: "ok", cached: true, body: JSON.parse(hit) as HistoryResponse };

  const since = new Date(nowMs - HISTORY_WINDOW_DAYS * 86_400_000).toISOString();
  const [rows, quotes] = await Promise.all([
    repo.mintHistory(mint, since, HISTORY_MAX_POINTS),
    repo.exitQuotesSince(mint, since, HISTORY_MAX_POINTS),
  ]);
  const checkPoints = rows
    .map((row): HistoryPoint => {
      let result: Partial<CheckResult> = {};
      try {
        result = JSON.parse(row.resultJson) as CheckResult;
      } catch {}
      const main = result.roundTrips?.find((r) => r.multiplier === 1);
      return {
        checkedAt: row.createdAt,
        sizeUsd: row.sizeUsd,
        verdict: row.verdict as Verdict,
        source: "check",
        exitLossPct: main ? nullablePct(main.lossPct) : null,
        exitOutUsd: main ? nullableDollarsBack(main.outUsd, main.inUsd) : null,
      };
    });
  const quotePoints = quotes.map((q): HistoryPoint => ({
    checkedAt: q.createdAt, sizeUsd: q.sizeUsd, verdict: null, source: "quote", exitLossPct: nullablePct(q.lossPct), exitOutUsd: nullableDollarsBack(q.outUsd, q.sizeUsd),
  }));
  const points = [...checkPoints, ...quotePoints]
    .sort((a, b) => a.checkedAt.localeCompare(b.checkedAt))
    .slice(-HISTORY_MAX_POINTS);
  const body: HistoryResponse = { mint, asOf: new Date(nowMs).toISOString(), windowDays: HISTORY_WINDOW_DAYS, points };
  if (points.length) await repo.putCachedResponse(key, JSON.stringify(body), nowMs + HISTORY_CACHE_TTL_MS);
  return { status: "ok", cached: false, body };
}
