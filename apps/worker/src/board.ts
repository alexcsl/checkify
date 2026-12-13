import { defaultPolicy } from "@checkify/core";
import type { CheckResult, SignalId, Status, Verdict } from "@checkify/core";
import { ATTRIBUTION } from "./check.ts";
import { nullableDollarsBack, nullablePct } from "./money.ts";
import type { BoardRow, PublicStats, Repo } from "./repo.ts";

export const BOARD_WINDOW_HOURS = 48;
export const BOARD_DEFAULT_LIMIT = 40;
export const BOARD_MAX_LIMIT = 100;
export const BOARD_CACHE_TTL_MS = 60_000;
export const STATS_CACHE_TTL_MS = 60_000;
export const REASON_MAX_CHARS = 140;
export const BOARD_FILTERS = ["all", "fails", "holds", "caution", "rwa", "insufficient"] as const;
export type BoardFilter = (typeof BOARD_FILTERS)[number];

const BOARD_CACHE_KEY = "board:v2";
const STATS_CACHE_KEY = "stats:v1";

export interface BoardItem {
  mint: string;
  symbol: string | null;
  name: string | null;
  verdict: Verdict;
  confidence: string;
  sizeUsd: number;
  exitLossPct: number | null;
  exitOutUsd: number | null;
  /** Round-trip loss at 0.5x, 1x and 3x the check size, for the trade-size slider. */
  curve: { inUsd: number; lossPct: number | null; outUsd: number | null }[] | null;
  reason: string | null;
  reasonSignal: SignalId | null;
  checkedAt: string;
  rwaAssetType: string | null;
}

export interface BoardResponse {
  asOf: string;
  windowHours: number;
  filter: BoardFilter;
  total: number;
  items: BoardItem[];
  source: string;
  attribution: typeof ATTRIBUTION;
}

export interface StatsResponse extends PublicStats {
  asOf: string;
}

const worstStatus: Record<Verdict, Status> = { holds: "pass", caution: "caution", fails: "fail", insufficient: "insufficient" };
const RWA_REASON = /tokenized ([^.]+?)\./;
export const REASON_PRIORITY: SignalId[] = [
  "exit_test",
  "authorities",
  "liquidity_age",
  "pool_divergence",
  "turnover",
  "size_uniformity",
  "holder_concentration",
  "sample_sufficiency",
  "volume_concentration",
  "round_trip_wallets",
  "launch_bundle",
];
const reasonRank = (id: SignalId): number => {
  const i = REASON_PRIORITY.indexOf(id);
  return i < 0 ? REASON_PRIORITY.length : i;
};
export const DEAD_LOSS_PCT = 95;

const RWA_LEAD = /^CoinGecko lists this token as a tokenized ([^.]+?)\.\s+Its\s/;

export function shortReason(text: string, max = REASON_MAX_CHARS): string {
  const lead = text.match(RWA_LEAD);
  const body = lead ? `Tokenized ${lead[1]}; its ${text.slice(lead[0].length)}` : text;
  const first = body.split(/(?<=\.)\s/)[0] ?? body;
  if (first.length <= max) return first;
  const cut = first.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[,;:]$/, "")}...`;
}

export function boardItem(row: BoardRow): BoardItem {
  let result: Partial<CheckResult> = {};
  try {
    result = JSON.parse(row.resultJson) as CheckResult;
  } catch {}
  const verdict = row.verdict as Verdict;
  const signals = result.signals ?? [];
  const deciding = signals.filter((s) => !defaultPolicy.contextOnlySignals.includes(s.id));
  const top = verdict === "holds"
    ? undefined
    : deciding.filter((s) => s.status === worstStatus[verdict]).sort((a, b) => reasonRank(a.id) - reasonRank(b.id))[0];
  const main = result.roundTrips?.find((r) => r.multiplier === 1);
  const rwa = row.rwaAssetType ?? signals.find((s) => s.id === "authorities")?.reason.match(RWA_REASON)?.[1] ?? null;
  return {
    mint: row.mint,
    symbol: row.symbol,
    name: row.name,
    verdict,
    confidence: row.confidence,
    sizeUsd: row.sizeUsd,
    exitLossPct: main ? nullablePct(main.lossPct) : null,
    exitOutUsd: main ? nullableDollarsBack(main.outUsd, main.inUsd) : null,
    curve: result.roundTrips?.length
      ? [...result.roundTrips].sort((a, b) => a.inUsd - b.inUsd).map((r) => ({ inUsd: r.inUsd, lossPct: nullablePct(r.lossPct), outUsd: nullableDollarsBack(r.outUsd, r.inUsd) }))
      : null,
    reason: top ? shortReason(top.reason) : null,
    reasonSignal: top?.id ?? null,
    checkedAt: row.createdAt,
    rwaAssetType: rwa,
  };
}

export function matchesFilter(item: BoardItem, filter: BoardFilter): boolean {
  if (filter === "all") return true;
  if (filter === "rwa") return item.rwaAssetType !== null;
  return item.verdict === filter;
}

export type BoardOutcome =
  | { status: "ok"; body: BoardResponse; cached: boolean }
  | { status: "invalid"; error: "invalid_filter" | "invalid_limit" };

export function parseBoardQuery(
  rawFilter: string | undefined, rawLimit: string | undefined,
): { filter: BoardFilter; limit: number } | { error: "invalid_filter" | "invalid_limit" } {
  const filter = (rawFilter || "all") as BoardFilter;
  if (!BOARD_FILTERS.includes(filter)) return { error: "invalid_filter" };
  if (rawLimit === undefined || rawLimit === "") return { filter, limit: BOARD_DEFAULT_LIMIT };
  const n = Number(rawLimit);
  if (!Number.isInteger(n) || n < 1) return { error: "invalid_limit" };
  return { filter, limit: Math.min(n, BOARD_MAX_LIMIT) };
}

export async function performBoard(
  repo: Repo, nowMs: number, rawFilter: string | undefined, rawLimit: string | undefined,
): Promise<BoardOutcome> {
  const query = parseBoardQuery(rawFilter, rawLimit);
  if ("error" in query) return { status: "invalid", error: query.error };

  let snapshot: { asOf: string; items: BoardItem[] };
  let cached = false;
  const hit = await repo.getCachedResponse(BOARD_CACHE_KEY, nowMs);
  if (hit) {
    snapshot = JSON.parse(hit) as typeof snapshot;
    cached = true;
  } else {
    const since = new Date(nowMs - BOARD_WINDOW_HOURS * 3_600_000).toISOString();
    const rows = await repo.latestCohortChecks(since);
    snapshot = { asOf: new Date(nowMs).toISOString(), items: rows.map(boardItem) };
    await repo.putCachedResponse(BOARD_CACHE_KEY, JSON.stringify(snapshot), nowMs + BOARD_CACHE_TTL_MS);
  }

  const isDecidedQuoted = (i: BoardItem) => i.verdict !== "insufficient" && i.exitLossPct !== null;
  const isDead = (i: BoardItem) => i.exitLossPct !== null && i.exitLossPct >= DEAD_LOSS_PCT;
  const matching = snapshot.items.filter((i) => matchesFilter(i, query.filter));
  const ordered =
    query.filter === "all"
      ? [
          ...matching.filter((i) => isDecidedQuoted(i) && !isDead(i)),
          ...matching.filter((i) => isDecidedQuoted(i) && isDead(i)),
          ...matching.filter((i) => !isDecidedQuoted(i)),
        ]
      : matching;
  return {
    status: "ok",
    cached,
    body: {
      asOf: snapshot.asOf,
      windowHours: BOARD_WINDOW_HOURS,
      filter: query.filter,
      total: ordered.length,
      items: ordered.slice(0, query.limit),
      source: "CoinGecko trending, megafilter, tokenized stocks and new Solana pools, checked every 30 minutes at $500",
      attribution: ATTRIBUTION,
    },
  };
}

export async function performStats(repo: Repo, nowMs: number): Promise<{ body: StatsResponse; cached: boolean }> {
  const hit = await repo.getCachedResponse(STATS_CACHE_KEY, nowMs);
  if (hit) return { body: JSON.parse(hit) as StatsResponse, cached: true };
  const body: StatsResponse = { ...(await repo.publicStats()), asOf: new Date(nowMs).toISOString() };
  await repo.putCachedResponse(STATS_CACHE_KEY, JSON.stringify(body), nowMs + STATS_CACHE_TTL_MS);
  return { body, cached: false };
}
