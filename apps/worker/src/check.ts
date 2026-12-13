import { score } from "@checkify/core";
import type { CheckResult, DataDeps, FetchRoundTripsFn, FetchSnapshotFn, MarketSnapshot, RoundTrip, RoundTripSet } from "@checkify/core";
import type { Env } from "./env.ts";
import type { CheckSource, Repo } from "./repo.ts";

export const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const BASE_CHECK_ASSETS: Readonly<Record<string, string>> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  So11111111111111111111111111111111111111112: "SOL",
};

export function baseAssetMessage(mint: string): string | null {
  const symbol = BASE_CHECK_ASSETS[mint];
  if (symbol === "SOL") {
    return "SOL is the base asset most Solana pools trade against, so there is no token exit to test and nothing to buy here. Check the token you want to buy instead.";
  }
  return symbol ? `${symbol} is what Checkify prices exits in, so there is no exit to test. Check the token you want to buy instead.` : null;
}
export const DEFAULT_SIZE_USD = 500;
export const MIN_SIZE_USD = 10;
export const MAX_SIZE_USD = 100_000;
export const MAX_SAMPLE_TRADES = 300;
export const CACHE_TTL_MS = 60_000;
export const RATE_LIMIT_PER_MINUTE = 10;
export const QUOTE_LIMIT_PER_MINUTE = 30;
export const GLOBAL_QUOTE_LIMIT_PER_MINUTE = 120;
export const MAX_MARKET_CACHE_CHARS = 800_000;
export const CLIENT_LIMIT_PER_DAY = 100;
export const GLOBAL_LIMIT_PER_MINUTE = 60;
export const GLOBAL_LIMIT_PER_DAY = 1500;
export const GLOBAL_HARD_LIMIT_PER_DAY = 3000;
const RATE_WINDOW_SEC = 60;
const WINDOWS_PER_DAY = 1440;

export function rateLimitKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export const ATTRIBUTION = { text: "Powered by CoinGecko", url: "https://www.coingecko.com/en/api" } as const;

export interface SampleTrade {
  wallet: string;
  kind: "buy" | "sell";
  volumeUsd: number;
}

export interface CheckResponse extends CheckResult {
  token: { symbol: string; name: string } | null;
  trades: SampleTrade[];
  attribution: typeof ATTRIBUTION;
}

export interface CheckContext {
  env: Pick<Env, "COINGECKO_API_KEY" | "JUPITER_API_KEY" | "SOLANA_RPC_URL" | "SOLANA_RPC_FALLBACK_URL">;
  repo: Repo;
  fetchSnapshot: FetchSnapshotFn;
  /** When set, round trips and size-independent market data are cached per mint so a new size only re-quotes Jupiter. */
  fetchRoundTrips?: FetchRoundTripsFn;
  now: () => number;
  fetch?: typeof fetch;
}

export type CheckOutcome =
  | { status: "ok"; body: CheckResponse; cached: boolean; cacheable?: boolean; persist?: () => Promise<void> }
  | { status: "not_found" }
  | { status: "rate_limited"; retryAfterSec: number }
  | { status: "error"; code: "base_asset"; message: string }
  | { status: "error"; code?: undefined };

export interface QuoteResponse {
  mint: string;
  sizeUsd: number;
  roundTrips: RoundTrip[] | null;
  quotedAt: string;
}

export type QuoteOutcome =
  | { status: "ok"; body: QuoteResponse; cached: boolean }
  | { status: "rate_limited"; retryAfterSec: number }
  | { status: "error"; code: "base_asset"; message: string }
  | { status: "error"; code?: undefined };

function dataDeps(ctx: CheckContext): DataDeps {
  return {
    cgKey: ctx.env.COINGECKO_API_KEY,
    jupKey: ctx.env.JUPITER_API_KEY || undefined,
    rpcUrl: ctx.env.SOLANA_RPC_URL,
    rpcFallbackUrl: ctx.env.SOLANA_RPC_FALLBACK_URL || undefined,
    mode: "live",
    fetch: ctx.fetch,
  };
}

function hasMintAuthorities(snapshot: MarketSnapshot): boolean {
  return snapshot.token !== null && snapshot.token.mintAuthority !== "unknown" && snapshot.token.freezeAuthority !== "unknown";
}

const tripsKey = (mint: string, sizeUsd: number) => `trips:${mint}:${sizeUsd}`;
const marketKey = (mint: string) => `market:${mint}`;

interface PendingCacheWrite {
  key: string;
  body: string;
}

async function cachedTrips(
  ctx: CheckContext,
  fetchTrips: FetchRoundTripsFn,
  mint: string,
  sizeUsd: number,
  pending?: PendingCacheWrite[],
): Promise<{ trips: RoundTripSet; cached: boolean }> {
  const nowMs = ctx.now();
  const hit = await ctx.repo.getCachedResponse(tripsKey(mint, sizeUsd), nowMs);
  if (hit) return { trips: JSON.parse(hit) as RoundTripSet, cached: true };
  const trips = await fetchTrips(mint, sizeUsd, dataDeps(ctx));
  const serialized = JSON.stringify(trips);
  if (pending) pending.push({ key: tripsKey(mint, sizeUsd), body: serialized });
  else await ctx.repo.putCachedResponse(tripsKey(mint, sizeUsd), serialized, nowMs + CACHE_TTL_MS);
  return { trips, cached: false };
}

/** Round trips only: the receipt, in about half a second. Shares its cache with the full check. */
export async function performQuote(ctx: CheckContext, mint: string, sizeUsd: number, ip: string): Promise<QuoteOutcome> {
  const baseMsg = baseAssetMessage(mint);
  if (baseMsg) return { status: "error", code: "base_asset", message: baseMsg };
  if (!ctx.fetchRoundTrips) return { status: "error" };
  const nowMs = ctx.now();
  const window = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC);
  const retryAfterSec = (window + 1) * RATE_WINDOW_SEC - Math.floor(nowMs / 1000);
  const fresh = !(await ctx.repo.getCachedResponse(tripsKey(mint, sizeUsd), nowMs));
  if (fresh) {
    const client = await sha256Hex(rateLimitKey(ip));
    if ((await ctx.repo.countHit(`${client}:quote`, window)) > QUOTE_LIMIT_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
    if ((await ctx.repo.countHit("global:quote", window)) > GLOBAL_QUOTE_LIMIT_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
  }
  try {
    const { trips, cached } = await cachedTrips(ctx, ctx.fetchRoundTrips, mint, sizeUsd);
    const quotedAt = trips.roundTrips?.find((t) => t.multiplier === 1)?.quotedAt ?? new Date(nowMs).toISOString();
    return { status: "ok", body: { mint, sizeUsd, roundTrips: trips.roundTrips, quotedAt }, cached };
  } catch {
    return { status: "error" };
  }
}

async function snapshotFor(
  ctx: CheckContext,
  mint: string,
  sizeUsd: number,
  useCache: boolean,
  pending?: PendingCacheWrite[],
): Promise<MarketSnapshot> {
  const deps = dataDeps(ctx);
  if (!useCache || !ctx.fetchRoundTrips) return ctx.fetchSnapshot(mint, sizeUsd, deps);
  const nowMs = ctx.now();
  const [{ trips }, market] = await Promise.all([
    cachedTrips(ctx, ctx.fetchRoundTrips, mint, sizeUsd, pending),
    ctx.repo.getCachedResponse(marketKey(mint), nowMs),
  ]);
  if (market) return { ...(JSON.parse(market) as MarketSnapshot), roundTrips: trips.roundTrips, fetchedAt: new Date(nowMs).toISOString() };
  const snapshot = await ctx.fetchSnapshot(mint, sizeUsd, deps, { trips });
  const text = JSON.stringify({ ...snapshot, roundTrips: null });
  if (snapshot.pools.length && hasMintAuthorities(snapshot) && text.length <= MAX_MARKET_CACHE_CHARS) {
    if (pending) pending.push({ key: marketKey(mint), body: text });
    else await ctx.repo.putCachedResponse(marketKey(mint), text, nowMs + CACHE_TTL_MS);
  }
  return snapshot;
}

export function parseSize(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_SIZE_USD;
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= MIN_SIZE_USD && n <= MAX_SIZE_USD ? n : null;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Gateable {
  verdict: string;
  signals?: { id: string; status: string }[];
  exitStatus?: string | null;
}

/** A buy needs a holds/caution verdict and an exit test that was actually measured, not insufficient. */
export function buyable(r: Gateable): boolean {
  const exit = r.signals ? r.signals.find((s) => s.id === "exit_test")?.status : r.exitStatus;
  return (r.verdict === "holds" || r.verdict === "caution") && (exit === "pass" || exit === "caution");
}

export interface ClientLimit {
  /** Identity limited alongside the IP, such as a wallet account; it is hashed before storage. */
  client?: string;
  /** Multiplier on the per-IP limits for callers that arrive through shared proxies, such as Blink clients. */
  ipScale?: number;
}

export const BLINK_IP_SCALE = 10;

export async function performCheck(
  ctx: CheckContext, mint: string, sizeUsd: number, ip: string, limit: ClientLimit = {},
): Promise<CheckOutcome> {
  const baseMsg = baseAssetMessage(mint);
  if (baseMsg) return { status: "error", code: "base_asset", message: baseMsg };
  const { repo } = ctx;
  const nowMs = ctx.now();
  const key = `${mint}:${sizeUsd}`;

  const cached = await repo.getCachedResponse(key, nowMs);
  if (cached) return { status: "ok", body: JSON.parse(cached) as CheckResponse, cached: true };

  const window = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC);
  const retryAfterSec = (window + 1) * RATE_WINDOW_SEC - Math.floor(nowMs / 1000);
  const day = Math.floor(window / WINDOWS_PER_DAY);
  const untilTomorrow = (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  const ids = [{ id: rateLimitKey(ip), scale: limit.ipScale ?? 1 }, ...(limit.client ? [{ id: limit.client, scale: 1 }] : [])];
  for (const { id, scale } of ids) {
    const client = await sha256Hex(id);
    if ((await repo.countHit(client, window)) > RATE_LIMIT_PER_MINUTE * scale) return { status: "rate_limited", retryAfterSec };
    if ((await repo.countHit(`${client}:day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > CLIENT_LIMIT_PER_DAY * scale) {
      return { status: "rate_limited", retryAfterSec: untilTomorrow };
    }
  }
  if ((await repo.countHit("global", window)) > GLOBAL_LIMIT_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
  if ((await repo.countHit(`global-day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > GLOBAL_LIMIT_PER_DAY) {
    return { status: "rate_limited", retryAfterSec: untilTomorrow };
  }

  return logCheck(ctx, mint, sizeUsd, "user", true);
}

/** Counts a paid check against the shared daily CoinGecko budget; only the hard ceiling blocks it. */
export async function countPaidCheck(repo: Repo, nowMs: number): Promise<number | null> {
  const day = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC / WINDOWS_PER_DAY);
  if ((await repo.countHit(`global-day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > GLOBAL_HARD_LIMIT_PER_DAY) {
    return (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  }
  return null;
}

export async function dailyCapReached(repo: Repo, nowMs: number): Promise<boolean> {
  const day = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC / WINDOWS_PER_DAY);
  return (await repo.countHit(`global-day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > GLOBAL_LIMIT_PER_DAY;
}

export async function logCheck(
  ctx: CheckContext, mint: string, sizeUsd: number, source: CheckSource, useCache: boolean, deferPersist = false,
): Promise<CheckOutcome> {
  const baseMsg = baseAssetMessage(mint);
  if (baseMsg) return { status: "error", code: "base_asset", message: baseMsg };
  const { repo } = ctx;
  const nowMs = ctx.now();
  const key = `${mint}:${sizeUsd}`;
  const pending: PendingCacheWrite[] | undefined = deferPersist ? [] : undefined;
  let snapshot;
  try {
    snapshot = await snapshotFor(ctx, mint, sizeUsd, useCache, pending);
  } catch {
    return { status: "error" };
  }
  if (snapshot.pools.length === 0) return { status: "not_found" };

  const result = score(snapshot, sizeUsd);
  const body: CheckResponse = {
    ...result,
    token: snapshot.token ? { symbol: snapshot.token.symbol, name: snapshot.token.name } : null,
    trades: (snapshot.trades ?? []).slice(0, MAX_SAMPLE_TRADES).map((t) => ({
      wallet: t.wallet,
      kind: t.kind,
      volumeUsd: Math.round(t.volumeUsd * 100) / 100,
    })),
    attribution: ATTRIBUTION,
  };

  const top = snapshot.pools[0];
  const checkRow = {
    mint,
    sizeUsd,
    verdict: result.verdict,
    confidence: result.confidence,
    engineVersion: result.engineVersion,
    policyVersion: result.policyVersion,
    snapshotHash: await sha256Hex(JSON.stringify(snapshot)),
    resultJson: JSON.stringify(result),
    priceUsd: top?.priceUsd ?? null,
    topPoolAddress: top?.address ?? null,
    topPoolReserveUsd: top?.reserveUsd ?? null,
    createdAt: new Date(nowMs).toISOString(),
    source,
    symbol: snapshot.token?.symbol ?? null,
    name: snapshot.token?.name ?? null,
    rwaAssetType: snapshot.token?.rwaAssetType ?? null,
  };
  const cacheable = useCache && hasMintAuthorities(snapshot);
  const persist = async () => {
    const expiresAtMs = ctx.now() + CACHE_TTL_MS;
    await repo.insertCheck(checkRow);
    for (const entry of pending ?? []) {
      await repo.putCachedResponse(entry.key, entry.body, expiresAtMs);
    }
    if (cacheable) await repo.putCachedResponse(key, JSON.stringify(body), expiresAtMs);
  };
  if (deferPersist) return { status: "ok", body, cached: false, cacheable, persist };
  await persist();
  return { status: "ok", body, cached: false, cacheable };
}
