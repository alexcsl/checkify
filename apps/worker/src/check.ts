import { score } from "@checkify/core";
import type { CheckResult, DataDeps, FetchSnapshotFn } from "@checkify/core";
import type { Env } from "./env.ts";
import type { CheckSource, Repo } from "./repo.ts";

export const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const DEFAULT_SIZE_USD = 500;
export const MIN_SIZE_USD = 10;
export const MAX_SIZE_USD = 100_000;
export const MAX_SAMPLE_TRADES = 300;
export const CACHE_TTL_MS = 60_000;
export const RATE_LIMIT_PER_MINUTE = 10;
export const CLIENT_LIMIT_PER_DAY = 100;
export const GLOBAL_LIMIT_PER_MINUTE = 60;
export const GLOBAL_LIMIT_PER_DAY = 1500;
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
  env: Pick<Env, "COINGECKO_API_KEY" | "JUPITER_API_KEY" | "SOLANA_RPC_URL">;
  repo: Repo;
  fetchSnapshot: FetchSnapshotFn;
  now: () => number;
  fetch?: typeof fetch;
}

export type CheckOutcome =
  | { status: "ok"; body: CheckResponse; cached: boolean }
  | { status: "not_found" }
  | { status: "rate_limited"; retryAfterSec: number }
  | { status: "error" };

export function parseSize(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_SIZE_USD;
  const n = Number(raw);
  return Number.isFinite(n) && n >= MIN_SIZE_USD && n <= MAX_SIZE_USD ? n : null;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function performCheck(ctx: CheckContext, mint: string, sizeUsd: number, ip: string): Promise<CheckOutcome> {
  const { repo } = ctx;
  const nowMs = ctx.now();
  const key = `${mint}:${sizeUsd}`;

  const cached = await repo.getCachedResponse(key, nowMs);
  if (cached) return { status: "ok", body: JSON.parse(cached) as CheckResponse, cached: true };

  const window = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC);
  const retryAfterSec = (window + 1) * RATE_WINDOW_SEC - Math.floor(nowMs / 1000);
  const client = await sha256Hex(rateLimitKey(ip));
  const day = Math.floor(window / WINDOWS_PER_DAY);
  const untilTomorrow = (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  if ((await repo.countHit(client, window)) > RATE_LIMIT_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
  if ((await repo.countHit(`${client}:day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > CLIENT_LIMIT_PER_DAY) {
    return { status: "rate_limited", retryAfterSec: untilTomorrow };
  }
  if ((await repo.countHit("global", window)) > GLOBAL_LIMIT_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
  if ((await repo.countHit(`global-day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > GLOBAL_LIMIT_PER_DAY) {
    return { status: "rate_limited", retryAfterSec: untilTomorrow };
  }

  return logCheck(ctx, mint, sizeUsd, "user", true);
}

export async function dailyCapReached(repo: Repo, nowMs: number): Promise<boolean> {
  const day = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC / WINDOWS_PER_DAY);
  return (await repo.countHit(`global-day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > GLOBAL_LIMIT_PER_DAY;
}

export async function logCheck(
  ctx: CheckContext, mint: string, sizeUsd: number, source: CheckSource, useCache: boolean,
): Promise<CheckOutcome> {
  const { repo } = ctx;
  const nowMs = ctx.now();
  const key = `${mint}:${sizeUsd}`;
  const deps: DataDeps = {
    cgKey: ctx.env.COINGECKO_API_KEY,
    jupKey: ctx.env.JUPITER_API_KEY || undefined,
    rpcUrl: ctx.env.SOLANA_RPC_URL,
    mode: "live",
    fetch: ctx.fetch,
  };
  let snapshot;
  try {
    snapshot = await ctx.fetchSnapshot(mint, sizeUsd, deps);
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
  await repo.insertCheck({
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
  });
  if (useCache) await repo.putCachedResponse(key, JSON.stringify(body), nowMs + CACHE_TTL_MS);
  return { status: "ok", body, cached: false };
}
