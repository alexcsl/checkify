import { score } from "@checkify/core";
import type { CheckResult, DataDeps, FetchSnapshotFn } from "@checkify/core";
import type { Env } from "./env.ts";
import type { Repo } from "./repo.ts";

export const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const DEFAULT_SIZE_USD = 500;
export const MIN_SIZE_USD = 10;
export const MAX_SIZE_USD = 100_000;
export const MAX_SAMPLE_TRADES = 300;
export const CACHE_TTL_MS = 60_000;
export const RATE_LIMIT_PER_MINUTE = 20;
const RATE_WINDOW_SEC = 60;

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
  const hits = await repo.countHit(await sha256Hex(ip), window);
  if (hits > RATE_LIMIT_PER_MINUTE) {
    return { status: "rate_limited", retryAfterSec: (window + 1) * RATE_WINDOW_SEC - Math.floor(nowMs / 1000) };
  }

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
  });
  await repo.putCachedResponse(key, JSON.stringify(body), nowMs + CACHE_TTL_MS);
  return { status: "ok", body, cached: false };
}
