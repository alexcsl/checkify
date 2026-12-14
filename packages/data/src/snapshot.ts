import type {
  DataDeps, RoundTripSet, Holder, MarketSnapshot, Pool, RoundTrip, TokenInfo, Trade, TraderStat,
} from "@checkify/core";
import { TRADE_PAGE_LIMIT } from "@checkify/core";
import { decodeEntities } from "./entities.ts";
import { ReplayMissError } from "./http.ts";

const CG_BASE = "https://pro-api.coingecko.com/api/v3";
const CG_NET = "/onchain/networks/solana";
const JUP_LITE = "https://lite-api.jup.ag/swap/v1/quote";
const JUP_PRO = "https://api.jup.ag/swap/v1/quote";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const AMM_AUTHORITIES = new Set([
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
  "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
]);
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const LOCKER_PROGRAMS = new Set([
  "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m",
  "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn",
]);
export const XSTOCKS_MINT_AUTHORITY = "7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj";
export const XSTOCKS_FREEZE_AUTHORITY = "JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs";
export const FETCH_TIMEOUT_MS = 8_000;
export const OWNER_BATCH = 10;
export const OWNER_LOOKUP_MAX = 20;
const MULTIPLIERS = [0.5, 1, 3] as const;
const MAX_TRADE_POOLS = 3;
const POOL_LABEL = /pool|vault|amm|raydium|orca|meteora|pump|lp\b/i;

type Json = any;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function guard<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ReplayMissError) throw e;
    return null;
  }
}

async function getJson(f: typeof fetch, url: string, init?: RequestInit): Promise<Json | null> {
  return guard(async () => {
    const res = await f(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    return await res.json();
  });
}

interface MintInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number | null;
  isToken2022: boolean;
  extensions: string[];
}

async function rpcJson(
  f: typeof fetch, rpcUrl: string, body: string, opts: { fallbackUrl?: string; retry?: boolean } = {},
): Promise<Json | null> {
  const attempt = async (url: string) =>
    guard(async () => {
      const res = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      const json: Json = res.ok ? await res.json() : null;
      if (!res.ok || json?.error !== undefined) {
        console.warn("rpc failed", res.status, String(json?.error?.code ?? ""), String(json?.error?.message ?? "").slice(0, 160));
      }
      return { limited: res.status === 429, json: json && json.error === undefined ? (json as Json) : null };
    });
  const first = await attempt(rpcUrl);
  if (first?.json) return first.json;
  if (opts.fallbackUrl && opts.fallbackUrl !== rpcUrl) {
    const second = await attempt(opts.fallbackUrl);
    if (second?.json) return second.json;
  }
  if (!opts.retry || first?.limited) return null;
  await new Promise((r) => setTimeout(r, 100));
  return (await attempt(rpcUrl))?.json ?? null;
}

async function fetchMint(
  f: typeof fetch, rpcUrl: string, mint: string, opts: { fallbackUrl?: string; retry?: boolean } = {},
): Promise<MintInfo | null> {
  const json = await rpcJson(
    f,
    rpcUrl,
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [mint, { encoding: "jsonParsed" }] }),
    opts,
  );
  const value = json?.result?.value;
  const parsed = value?.data?.parsed;
  if (!value || parsed?.type !== "mint") return null;
  const info = parsed.info ?? {};
  return {
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    decimals: num(info.decimals),
    isToken2022: value.owner === TOKEN_2022,
    extensions: Array.isArray(info.extensions)
      ? info.extensions.map((e: Json) => e?.extension).filter((e: unknown): e is string => typeof e === "string")
      : [],
  };
}

async function fetchProgramOwners(
  f: typeof fetch, rpcUrl: string, addresses: string[], opts: { fallbackUrl?: string; retry?: boolean } = {},
): Promise<Map<string, string | null> | null> {
  const ask = addresses.slice(0, OWNER_LOOKUP_MAX);
  if (!ask.length) return new Map();
  const chunks = Array.from({ length: Math.ceil(ask.length / OWNER_BATCH) }, (_, i) => ask.slice(i * OWNER_BATCH, (i + 1) * OWNER_BATCH));
  const out = new Map<string, string | null>();
  for (const chunk of chunks) {
    const json = await rpcJson(
      f,
      rpcUrl,
      JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "getMultipleAccounts",
        params: [chunk, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }],
      }),
      opts,
    );
    const values = json?.result?.value;
    if (!Array.isArray(values) || values.length !== chunk.length) return null;
    chunk.forEach((a, j) => out.set(a, values[j]?.owner ?? null));
  }
  return out;
}

const RWA_TTL_MS = 24 * 60 * 60 * 1000;
let rwaCache: { at: number; types: Map<string, string> } | null = null;

export function resetRwaCache(): void {
  rwaCache = null;
}

/** Backed Finance xStocks share one mint and freeze authority; CoinGecko's RWA list misses some of them. */
export function isBackedXStock(rpc: Pick<MintInfo, "mintAuthority" | "freezeAuthority"> | null): boolean {
  return rpc?.mintAuthority === XSTOCKS_MINT_AUTHORITY && rpc.freezeAuthority === XSTOCKS_FREEZE_AUTHORITY;
}

async function rwaAssetType(
  f: typeof fetch, cg: (path: string) => Promise<Json | null>, coingeckoId: string | null,
): Promise<string | null> {
  if (!coingeckoId) return null;
  if (!rwaCache || Date.now() - rwaCache.at > RWA_TTL_MS) {
    const list = await cg("/rwas/list");
    if (!Array.isArray(list)) return null;
    const types = new Map<string, string>();
    for (const r of list) if (typeof r?.id === "string" && typeof r?.asset_type === "string") types.set(r.id, r.asset_type);
    rwaCache = { at: Date.now(), types };
  }
  return rwaCache.types.get(coingeckoId) ?? rwaCache.types.get(coingeckoId.replace(/-xstocks?$/, "")) ?? null;
}

function parseTokenInfo(mint: string, json: Json | null, rpc: MintInfo | null, pools: Pool[], poolsOk: boolean): TokenInfo | null {
  const a = json?.data?.attributes;
  if (!a && !rpc) return null;
  const created = pools.map((p) => p.createdAt).filter((c): c is string => !!c).sort()[0] ?? null;
  const dist = num(a?.holders?.distribution_percentage?.top_10);
  return {
    mint,
    symbol: decodeEntities(a?.symbol ?? ""),
    name: decodeEntities(a?.name ?? ""),
    decimals: rpc?.decimals ?? num(a?.decimals) ?? 0,
    createdAt: poolsOk ? created : null,
    mintAuthority: rpc ? rpc.mintAuthority : "unknown",
    freezeAuthority: rpc ? rpc.freezeAuthority : "unknown",
    isToken2022: rpc?.isToken2022 ?? false,
    extensions: rpc?.extensions ?? [],
    gtScore: num(a?.gt_score),
    top10HolderPct: dist,
    holderCount: num(a?.holders?.count),
    coingeckoId: typeof a?.coingecko_coin_id === "string" && a.coingecko_coin_id ? a.coingecko_coin_id : null,
    rwaAssetType: null,
    ...parseInsider(a),
  };
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export function parseInsider(a: Json | null | undefined): Pick<
  TokenInfo, "developerAddress" | "developerHoldingPct" | "holderDistribution" | "launchpad" | "isHoneypot" | "gtScoreDetails"
> {
  const dist = a?.holders?.distribution_percentage;
  const buckets = dist && typeof dist === "object"
    ? Object.entries(dist)
      .map(([bucket, v]) => ({ bucket, pct: num(v) }))
      .filter((x): x is { bucket: string; pct: number } => x.pct !== null)
    : [];
  const lp = a?.launchpad_details;
  const gt = a?.gt_score_details;
  const hp = a?.is_honeypot;
  return {
    developerAddress: str(a?.developer_address),
    developerHoldingPct: num(a?.developer_holding_percentage),
    holderDistribution: buckets.length ? buckets : null,
    launchpad: lp && typeof lp === "object"
      ? {
        graduationPct: num(lp.graduation_percentage),
        completed: bool(lp.completed),
        completedAt: str(lp.completed_at),
        migratedPoolAddress: str(lp.migrated_destination_pool_address),
      }
      : null,
    isHoneypot: typeof hp === "boolean" ? hp : hp === "yes" ? true : hp === "no" ? false : hp === "unknown" ? "unknown" : null,
    gtScoreDetails: gt && typeof gt === "object"
      ? { pool: num(gt.pool), transaction: num(gt.transaction), creation: num(gt.creation), info: num(gt.info), holders: num(gt.holders) }
      : null,
  };
}

function parsePools(json: Json | null): Pool[] | null {
  if (!Array.isArray(json?.data)) return null;
  const pools: Pool[] = [];
  for (const p of json.data) {
    const a = p?.attributes;
    const price = num(a?.token_price_usd);
    const reserve = num(a?.reserve_in_usd);
    if (!a?.address || price === null || reserve === null) continue;
    pools.push({
      address: a.address,
      dex: p.relationships?.dex?.data?.id ?? "unknown",
      priceUsd: price,
      reserveUsd: reserve,
      volume24hUsd: num(a.volume_usd?.h24) ?? 0,
      createdAt: a.pool_created_at ?? null,
    });
  }
  return pools.sort((x, y) => y.reserveUsd - x.reserveUsd);
}

function parseTrades(json: Json | null, pool: string): Trade[] | null {
  if (!Array.isArray(json?.data)) return null;
  const trades: Trade[] = [];
  for (const t of json.data) {
    const a = t?.attributes;
    const vol = num(a?.volume_in_usd);
    if (
      !a ||
      vol === null ||
      typeof a.tx_from_address !== "string" ||
      !a.tx_from_address ||
      (a.kind !== "buy" && a.kind !== "sell") ||
      typeof a.block_timestamp !== "string" ||
      !a.block_timestamp
    ) continue;
    trades.push({
      pool,
      wallet: a.tx_from_address,
      kind: a.kind,
      volumeUsd: vol,
      blockTime: a.block_timestamp,
      anomalous: a.is_anomalous === true,
    });
  }
  return trades;
}

function parseTraders(json: Json | null): TraderStat[] | null {
  const list = json?.data?.attributes?.traders;
  if (!Array.isArray(list)) return null;
  const out: TraderStat[] = [];
  for (const t of list) {
    const buy = num(t?.total_buy_usd);
    const sell = num(t?.total_sell_usd);
    if (!t?.address || buy === null || sell === null) continue;
    out.push({ wallet: t.address, buyUsd: buy, sellUsd: sell });
  }
  return out;
}

interface RawHolder { address: string; pct: number; label: string | null }

function parseHolders(json: Json | null): RawHolder[] | null {
  const list = json?.data?.attributes?.holders;
  if (!Array.isArray(list)) return null;
  const out: RawHolder[] = [];
  for (const h of list) {
    const pct = num(h?.percentage);
    if (!h?.address || pct === null) continue;
    out.push({ address: h.address, pct, label: typeof h.label === "string" ? h.label : null });
  }
  return out;
}

/**
 * Holder.isPool heuristic (best effort): true when the holder address equals a known pool
 * address, a Jupiter route AMM key or a known AMM authority PDA, the CoinGecko label names a
 * pool/DEX, or the address is an account owned by a known AMM/DEX program (Orca, Meteora,
 * Raydium CLMM/CPMM and pump pools hold their vaults under the pool state account). Null when
 * account owners could not be read, so pool accounts cannot be told apart from holders.
 */
async function classifyHolders(
  f: typeof fetch, rpcUrl: string, raw: RawHolder[], poolAddrs: Set<string>, opts: { fallbackUrl?: string; retry?: boolean } = {},
): Promise<Holder[]> {
  const owners = await fetchProgramOwners(f, rpcUrl, raw.map((h) => h.address), opts);
  return raw.map((h) => {
    const known = poolAddrs.has(h.address) || AMM_AUTHORITIES.has(h.address) || (h.label !== null && POOL_LABEL.test(h.label));
    if (known) return { address: h.address, pct: h.pct, isPool: true };
    if (!owners || !owners.has(h.address)) return { address: h.address, pct: h.pct, isPool: null };
    const owner = owners.get(h.address) ?? null;
    if (owner === null || owner === SYSTEM_PROGRAM || LOCKER_PROGRAMS.has(owner)) return { address: h.address, pct: h.pct, isPool: false };
    return { address: h.address, pct: h.pct, isPool: true };
  });
}

interface QuoteResult {
  json: Json | null;
  rejected: boolean;
}

async function jupQuoteResult(
  f: typeof fetch, jupKey: string | undefined, params: URLSearchParams,
): Promise<QuoteResult> {
  const qs = params.toString();
  const tryUrl = async (url: string, headers: Record<string, string>) => {
    try {
      const res = await f(`${url}?${qs}`, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) return { json: await res.json(), rejected: false, retry: false };
      return { json: null, rejected: res.status === 400, retry: res.status !== 400 };
    } catch (e) {
      if (e instanceof ReplayMissError) throw e;
      return { json: null, rejected: false, retry: true };
    }
  };
  const lite = await tryUrl(JUP_LITE, {});
  if (lite.json || !lite.retry || !jupKey) return lite;
  return tryUrl(JUP_PRO, { "x-api-key": jupKey });
}

async function jupQuote(
  f: typeof fetch, jupKey: string | undefined, params: URLSearchParams,
): Promise<Json | null> {
  return (await jupQuoteResult(f, jupKey, params)).json;
}

export const EXIT_QUOTE_CALLS_WORST = 4;

export type ExitQuote =
  | { status: "ok"; inUsd: number; outUsd: number; lossPct: number; quotedAt: string }
  | { status: "no_route" }
  | { status: "error" };

/**
 * 1x round trip (USDC -> token -> USDC) through Jupiter only. Two quote calls, up to four when
 * the lite endpoint fails and a pro key is set. A 400 from Jupiter or a zero sell output counts
 * as no route; network errors and 5xx/429 count as error so callers can skip instead of alerting.
 */
export async function quoteExit(
  mint: string, sizeUsd: number, deps: { jupKey?: string; fetch?: typeof fetch },
): Promise<ExitQuote> {
  const f = deps.fetch ?? fetch;
  const quotedAt = new Date().toISOString();
  const buy = await jupQuoteResult(f, deps.jupKey, new URLSearchParams({
    inputMint: USDC, outputMint: mint, amount: String(Math.round(sizeUsd * 1e6)), slippageBps: "50", swapMode: "ExactIn",
  }));
  if (!buy.json) return { status: buy.rejected ? "no_route" : "error" };
  const buyOut = buy.json.outAmount;
  if (!buyOut || buyOut === "0") return { status: "no_route" };
  const sell = await jupQuoteResult(f, deps.jupKey, new URLSearchParams({
    inputMint: mint, outputMint: USDC, amount: String(buyOut), slippageBps: "50", swapMode: "ExactIn",
  }));
  if (!sell.json) return { status: sell.rejected ? "no_route" : "error" };
  const sellOut = num(sell.json.outAmount);
  if (sellOut === null) return { status: "error" };
  if (sellOut === 0) return { status: "no_route" };
  const outUsd = sellOut / 1e6;
  return { status: "ok", inUsd: sizeUsd, outUsd, lossPct: ((sizeUsd - outUsd) / sizeUsd) * 100, quotedAt };
}

function probeSellAmount(buyOut: unknown): string | null {
  try {
    const probe = BigInt(String(buyOut)) / 10_000n;
    return probe > 0n ? probe.toString() : null;
  } catch {
    return null;
  }
}

async function roundTrip(
  f: typeof fetch, jupKey: string | undefined, mint: string, mult: 0.5 | 1 | 3, sizeUsd: number, ammKeys: Set<string>,
): Promise<RoundTrip | null> {
  const inUsd = sizeUsd * mult;
  const quotedAt = new Date().toISOString();
  const buy = await jupQuote(f, jupKey, new URLSearchParams({
    inputMint: USDC, outputMint: mint, amount: String(Math.round(inUsd * 1e6)), slippageBps: "50", swapMode: "ExactIn",
  }));
  const buyOut = buy?.outAmount;
  if (!buyOut || buyOut === "0") return null;
  const routeOf = (q: Json | null): string[] =>
    (q?.routePlan ?? []).map((r: Json) => {
      if (r?.swapInfo?.ammKey) ammKeys.add(r.swapInfo.ammKey);
      return r?.swapInfo?.label ?? "unknown";
    });
  const sellRes = await jupQuoteResult(f, jupKey, new URLSearchParams({
    inputMint: mint, outputMint: USDC, amount: String(buyOut), slippageBps: "50", swapMode: "ExactIn",
  }));
  if (sellRes.rejected) {
    const probeAmt = probeSellAmount(buyOut);
    if (probeAmt !== null) {
      const probeRes = await jupQuoteResult(f, jupKey, new URLSearchParams({
        inputMint: mint, outputMint: USDC, amount: probeAmt, slippageBps: "50", swapMode: "ExactIn",
      }));
      if (!probeRes.json && !probeRes.rejected) return null;
      const probeOut = num(probeRes.json?.outAmount);
      if (probeOut !== null && probeOut > 0) {
        routeOf(probeRes.json);
        return {
          multiplier: mult,
          inUsd,
          outUsd: null,
          lossPct: null,
          sellLimit: "exceeds_depth",
          buyRoute: routeOf(buy),
          sellRoute: [],
          quotedAt,
        };
      }
    }
    return {
      multiplier: mult,
      inUsd,
      outUsd: 0,
      lossPct: 100,
      buyRoute: routeOf(buy),
      sellRoute: [],
      quotedAt,
    };
  }
  const sell = sellRes.json;
  const sellOut = num(sell?.outAmount);
  if (sellOut === null) return null;
  const outUsd = sellOut / 1e6;
  return {
    multiplier: mult, inUsd, outUsd, lossPct: ((inUsd - outUsd) / inUsd) * 100,
    buyRoute: routeOf(buy), sellRoute: routeOf(sell), quotedAt,
  };
}

export async function fetchRoundTrips(mint: string, sizeUsd: number, deps: DataDeps): Promise<RoundTripSet> {
  const f = deps.fetch ?? fetch;
  const ammKeys = new Set<string>();
  const trips = await Promise.all(MULTIPLIERS.map((m) => guard(() => roundTrip(f, deps.jupKey, mint, m, sizeUsd, ammKeys))));
  const roundTrips = trips.filter((t): t is RoundTrip => t !== null);
  return { roundTrips: roundTrips.length ? roundTrips : null, ammKeys: [...ammKeys] };
}

export async function fetchSnapshot(
  mint: string, sizeUsd: number, deps: DataDeps, pre: { trips?: RoundTripSet } = {},
): Promise<MarketSnapshot> {
  if (deps.mode !== "live" && !deps.fetch) {
    throw new Error(`mode "${deps.mode}" needs the fixture wrapper: import fetchSnapshot from "@checkify/data/node"`);
  }
  const f = deps.fetch ?? fetch;
  const cg = (path: string) =>
    getJson(f, `${CG_BASE}${path}`, { headers: { "x-cg-pro-api-key": deps.cgKey, accept: "application/json" } });

  const poolsReq = cg(`${CG_NET}/tokens/${mint}/pools?page=1`);
  const tradesReq = poolsReq.then(async (poolsJson) => {
    const pools = parsePools(poolsJson) ?? [];
    if (!pools.length) return null;
    const results = await Promise.all(
      pools.slice(0, MAX_TRADE_POOLS).map(async (p) => {
        const json = await cg(`${CG_NET}/pools/${p.address}/trades`);
        const full = Array.isArray(json?.data) && json.data.length >= TRADE_PAGE_LIMIT;
        return { pool: p.address, full, trades: parseTrades(json, p.address) };
      }),
    );
    const ok = results.filter((r): r is { pool: string; full: boolean; trades: Trade[] } => r.trades !== null);
    return ok.length
      ? {
        trades: ok.flatMap((r) => r.trades).sort((a, b) => b.blockTime.localeCompare(a.blockTime)),
        saturated: ok.filter((r) => r.full).map((r) => r.pool),
      }
      : null;
  });
  const tripsReq = pre.trips ? Promise.resolve(pre.trips) : fetchRoundTrips(mint, sizeUsd, deps);
  const rpcOpts = { fallbackUrl: deps.rpcFallbackUrl, retry: deps.mode === "live" };
  const tokenReq = Promise.all([cg(`${CG_NET}/tokens/${mint}/info`), poolsReq, fetchMint(f, deps.rpcUrl, mint, rpcOpts)]).then(
    async ([infoJson, poolsJson, rpcMint]) => {
      const parsed = parsePools(poolsJson);
      const token = parseTokenInfo(mint, infoJson, rpcMint, parsed ?? [], parsed !== null);
      if (token) {
        const listed = await rwaAssetType(f, cg, token.coingeckoId ?? null);
        token.rwaAssetType = listed ?? (isBackedXStock(rpcMint) ? "stock" : null);
        if (token.rwaAssetType) token.rwaSource = listed ? "coingecko" : "solana_rpc";
      }
      return token;
    },
  );
  const holdersReq = Promise.all([cg(`${CG_NET}/tokens/${mint}/top_holders?holders=40`), poolsReq, tripsReq]).then(
    ([holdersJson, poolsJson, trips]) => {
      const raw = parseHolders(holdersJson);
      if (!raw) return null;
      const pools = parsePools(poolsJson) ?? [];
      return classifyHolders(f, deps.rpcUrl, raw, new Set([...pools.map((p) => p.address), ...trips.ammKeys]), rpcOpts);
    },
  );
  const [poolsJson, tradersJson, trips, token, topHolders, tradeSample] = await Promise.all([
    poolsReq,
    cg(`${CG_NET}/tokens/${mint}/top_traders?traders=50`),
    tripsReq,
    tokenReq,
    holdersReq,
    tradesReq,
  ]);
  const pools = parsePools(poolsJson) ?? [];

  return {
    mint,
    fetchedAt: new Date().toISOString(),
    token,
    pools,
    trades: tradeSample?.trades ?? null,
    topTraders: parseTraders(tradersJson),
    topHolders,
    roundTrips: trips.roundTrips,
    ...(tradeSample?.saturated.length ? { saturatedTradePools: tradeSample.saturated } : {}),
  };
}
