import { decodeEntities } from "@checkify/data";
import { isAddress } from "@solana/addresses";
import { rateLimitKey, sha256Hex } from "./check.ts";
import type { Env } from "./env.ts";
import type { Repo } from "./repo.ts";
import { TOKEN_PROGRAM, USDC_MINT, WSOL_MINT, deriveAta } from "./swap.ts";

export const CG_BASE = "https://pro-api.coingecko.com/api/v3";
export const JUP_LITE = "https://lite-api.jup.ag";
export const JUP_PRO = "https://api.jup.ag";
export const PORTFOLIO_LIMIT_PER_MINUTE = 3;
export const PORTFOLIO_LIMIT_PER_DAY = 20;
export const PORTFOLIO_GLOBAL_PER_MINUTE = 30;
export const PORTFOLIO_GLOBAL_PER_DAY = 1000;
export const PORTFOLIO_CACHE_TTL_MS = 60_000;
export const PRICE_BATCH = 100;
export const META_BATCH = 30;
export const FETCH_TIMEOUT_MS = 8_000;
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
export const BASE_ASSETS = new Map([[WSOL_MINT, "SOL"], [USDC_MINT, "USDC"], [USDT_MINT, "USDT"]]);
export const MAX_PRICE_BATCHES = 2;
export const MAX_ROWS = 50;
export const MAX_QUOTES = 15;
export const MAX_UNPRICED_LISTED = 10;
export const DUST_USD = 0.01;
export const LOSS_FLAG_PCT = 15;
export const VERDICT_WINDOW_MS = 24 * 60 * 60 * 1000;
const RATE_WINDOW_SEC = 60;
const WINDOWS_PER_DAY = 1440;

export const PORTFOLIO_ATTRIBUTION = {
  prices: { text: "Powered by CoinGecko", url: "https://www.coingecko.com/en/api" },
  quotes: { text: "Exit quotes from Jupiter", url: "https://jup.ag" },
} as const;

export interface PortfolioContext {
  env: Pick<Env, "COINGECKO_API_KEY" | "JUPITER_API_KEY">;
  repo: Repo;
  now: () => number;
  fetch?: typeof fetch;
}

export type ExitStatus = "quoted" | "stable" | "no_route" | "not_quoted" | "quote_failed";

export interface WalletPnl {
  realizedUsd: number | null;
  unrealizedUsd: number | null;
  totalTokens: number | null;
  endpoint: string;
}

export interface PortfolioRow {
  mint: string;
  symbol: string | null;
  name: string | null;
  amount: number;
  raw: string;
  sellRaw: string;
  priceUsd: number;
  valueUsd: number;
  exit: { status: ExitStatus; returnUsd: number | null; lossPct: number | null; priceImpactPct: number | null };
  flag: "loss" | "cannot_sell" | null;
  lastCheck: { verdict: string; sizeUsd: number; checkedAt: string } | null;
  pnl?: { realizedUsd: number | null; unrealizedUsd: number | null } | null;
  /** Set for SOL, USDC and USDT: a base asset with no exit risk to check. */
  baseAsset?: string;
}

export interface PortfolioResponse {
  owner: string;
  asOf: string;
  totals: {
    quotedValueUsd: number;
    exitUsd: number;
    lossPct: number | null;
    notQuotedValueUsd: number;
    notQuotedCount: number;
  };
  pnl: WalletPnl | null;
  sol: { amount: number; priceUsd: number | null; valueUsd: number | null } | null;
  rows: PortfolioRow[];
  others: { count: number; valueUsd: number };
  unpriced: { count: number; beyondPriceCap: number; mints: { mint: string; amount: number }[] };
  dustCount: number;
  attribution: typeof PORTFOLIO_ATTRIBUTION;
}

export type PortfolioOutcome =
  | { status: "ok"; body: PortfolioResponse; cached: boolean }
  | { status: "invalid" }
  | { status: "rate_limited"; retryAfterSec: number }
  | { status: "error" };

export interface HoldingAccount {
  address: string;
  raw: bigint;
  programId: string;
  frozen: boolean;
}

export interface Holding {
  mint: string;
  raw: bigint;
  decimals: number;
  accounts?: HoldingAccount[];
}

interface HoldingsJson {
  amount?: string;
  tokens?: Record<string, { account?: string; amount?: string; decimals?: number; programId?: string; isFrozen?: boolean }[]>;
}

export function parseHoldings(json: HoldingsJson): { lamports: bigint; tokens: Holding[] } {
  const tokens: Holding[] = [];
  for (const [mint, accounts] of Object.entries(json.tokens ?? {})) {
    let raw = 0n;
    let decimals: number | null = null;
    const list: HoldingAccount[] = [];
    for (const a of accounts ?? []) {
      if (typeof a.amount === "string" && /^\d+$/.test(a.amount)) {
        raw += BigInt(a.amount);
        if (typeof a.account === "string" && isAddress(a.account)) {
          list.push({ address: a.account, raw: BigInt(a.amount), programId: a.programId ?? TOKEN_PROGRAM, frozen: a.isFrozen === true });
        }
      }
      if (typeof a.decimals === "number") decimals = a.decimals;
    }
    if (raw > 0n && decimals !== null) tokens.push({ mint, raw, decimals, accounts: list });
  }
  const lamports = typeof json.amount === "string" && /^\d+$/.test(json.amount) ? BigInt(json.amount) : 0n;
  return { lamports, tokens };
}

export function uiAmount(raw: bigint, decimals: number): number {
  const scale = 10n ** BigInt(decimals);
  return Number(raw / scale) + Number(raw % scale) / Number(scale);
}

async function rateLimit(ctx: PortfolioContext, ip: string): Promise<number | null> {
  const nowMs = ctx.now();
  const window = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC);
  const retryAfterSec = (window + 1) * RATE_WINDOW_SEC - Math.floor(nowMs / 1000);
  const day = Math.floor(window / WINDOWS_PER_DAY);
  const untilTomorrow = (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  const client = `portfolio:${await sha256Hex(rateLimitKey(ip))}`;
  if ((await ctx.repo.countHit(client, window)) > PORTFOLIO_LIMIT_PER_MINUTE) return retryAfterSec;
  if ((await ctx.repo.countHit(`${client}:day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > PORTFOLIO_LIMIT_PER_DAY) return untilTomorrow;
  if ((await ctx.repo.countHit("portfolio-global", window)) > PORTFOLIO_GLOBAL_PER_MINUTE) return retryAfterSec;
  if ((await ctx.repo.countHit(`portfolio-global-day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > PORTFOLIO_GLOBAL_PER_DAY) return untilTomorrow;
  return null;
}

type JupResult<T> = { ok: true; json: T } | { ok: false; status: number };

async function jupiter<T>(ctx: PortfolioContext, path: string): Promise<JupResult<T>> {
  const f = ctx.fetch ?? fetch;
  const attempt = async (base: string, headers: Record<string, string>): Promise<JupResult<T>> => {
    try {
      const res = await f(`${base}${path}`, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) return { ok: true, json: (await res.json()) as T };
      return { ok: false, status: res.status };
    } catch {
      return { ok: false, status: 0 };
    }
  };
  const lite = await attempt(JUP_LITE, {});
  if (lite.ok || lite.status === 400 || !ctx.env.JUPITER_API_KEY) return lite;
  return attempt(JUP_PRO, { "x-api-key": ctx.env.JUPITER_API_KEY });
}

async function coingecko<T>(ctx: PortfolioContext, path: string): Promise<T | null> {
  const f = ctx.fetch ?? fetch;
  try {
    const res = await f(`${CG_BASE}${path}`, {
      headers: { accept: "application/json", "x-cg-pro-api-key": ctx.env.COINGECKO_API_KEY },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

async function fetchPrices(ctx: PortfolioContext, mints: string[]): Promise<Map<string, number> | null> {
  const batches: string[][] = [];
  for (let i = 0; i < mints.length && batches.length < MAX_PRICE_BATCHES; i += PRICE_BATCH) batches.push(mints.slice(i, i + PRICE_BATCH));
  const results = await Promise.all(
    batches.map((b) =>
      coingecko<{ data?: { attributes?: { token_prices?: Record<string, string | null> } } }>(
        ctx,
        `/onchain/simple/networks/solana/token_price/${b.join(",")}`,
      ),
    ),
  );
  if (results.length > 0 && results.every((r) => r === null)) return null;
  const prices = new Map<string, number>();
  for (const r of results) {
    for (const [mint, value] of Object.entries(r?.data?.attributes?.token_prices ?? {})) {
      const n = Number(value);
      if (value !== null && Number.isFinite(n) && n > 0) prices.set(mint, n);
    }
  }
  return prices;
}

async function fetchMeta(ctx: PortfolioContext, mints: string[]): Promise<Map<string, { symbol: string; name: string }>> {
  const meta = new Map<string, { symbol: string; name: string }>();
  const batches: string[][] = [];
  for (let i = 0; i < mints.length; i += META_BATCH) batches.push(mints.slice(i, i + META_BATCH));
  const results = await Promise.all(
    batches.map((b) =>
      coingecko<{ data?: { attributes?: { address?: string; symbol?: string; name?: string } }[] }>(
        ctx,
        `/onchain/networks/solana/tokens/multi/${b.join(",")}`,
      ),
    ),
  );
  for (const json of results) {
    for (const t of json?.data ?? []) {
      const a = t.attributes;
      if (a?.address && a.symbol) meta.set(a.address, { symbol: decodeEntities(a.symbol), name: decodeEntities(a.name ?? a.symbol) });
    }
  }
  return meta;
}

const PNL_ENDPOINT = "/onchain/wallets/{wallet_address}/pnl";

function parseNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

interface RawWalletPnl {
  data?: {
    attributes?: {
      total_realized_pnl_usd?: string | number | null;
      total_unrealized_pnl_usd?: string | number | null;
      total_tokens?: number | null;
      token_stats?: { address?: string; realized_pnl_usd?: string | number | null; unrealized_pnl_usd?: string | number | null }[];
    };
  };
}

async function fetchWalletPnl(
  ctx: PortfolioContext, owner: string,
): Promise<{ summary: WalletPnl | null; byMint: Map<string, { realizedUsd: number | null; unrealizedUsd: number | null }> }> {
  const byMint = new Map<string, { realizedUsd: number | null; unrealizedUsd: number | null }>();
  const json = await coingecko<RawWalletPnl>(ctx, `/onchain/wallets/${owner}/pnl?networks=solana`);
  const a = json?.data?.attributes;
  if (!a) return { summary: null, byMint };
  const realized = parseNum(a.total_realized_pnl_usd);
  const unrealized = parseNum(a.total_unrealized_pnl_usd);
  const totalTokens = parseNum(a.total_tokens);
  for (const s of a.token_stats ?? []) {
    if (!s?.address) continue;
    const r = parseNum(s.realized_pnl_usd);
    const u = parseNum(s.unrealized_pnl_usd);
    if (r !== null || u !== null) byMint.set(s.address, { realizedUsd: r === null ? null : round2(r), unrealizedUsd: u === null ? null : round2(u) });
  }
  const summary: WalletPnl | null =
    realized !== null || unrealized !== null || totalTokens !== null
      ? {
        realizedUsd: realized === null ? null : round2(realized),
        unrealizedUsd: unrealized === null ? null : round2(unrealized),
        totalTokens: totalTokens === null ? null : Math.round(totalTokens),
        endpoint: PNL_ENDPOINT,
      }
      : null;
  return { summary, byMint };
}

export function unfrozenRaw(h: Holding): bigint {
  const frozen = (h.accounts ?? []).reduce((sum, a) => (a.frozen ? sum + a.raw : sum), 0n);
  return frozen >= h.raw ? 0n : h.raw - frozen;
}

async function quoteExit(ctx: PortfolioContext, h: Holding): Promise<{ status: ExitStatus; returnUsd: number | null; priceImpactPct: number | null }> {
  const amount = unfrozenRaw(h);
  if (amount === 0n) return { status: "no_route", returnUsd: 0, priceImpactPct: null };
  const params = new URLSearchParams({
    inputMint: h.mint,
    outputMint: USDC_MINT,
    amount: amount.toString(),
    slippageBps: "50",
    swapMode: "ExactIn",
  });
  const res = await jupiter<{ outAmount?: string; priceImpactPct?: string | number }>(ctx, `/swap/v1/quote?${params}`);
  if (!res.ok) return { status: res.status === 400 ? "no_route" : "quote_failed", returnUsd: res.status === 400 ? 0 : null, priceImpactPct: null };
  const out = Number(res.json.outAmount);
  if (!Number.isFinite(out) || out <= 0) return { status: "no_route", returnUsd: 0, priceImpactPct: null };
  const impact = Math.abs(Number(res.json.priceImpactPct ?? NaN));
  return { status: "quoted", returnUsd: out / 1e6, priceImpactPct: Number.isFinite(impact) ? impact * 100 : null };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** One swap spends only the owner's associated token account, so only an unfrozen ATA balance is sellable in one transaction. */
export async function sellableRaw(owner: string, h: Holding): Promise<bigint> {
  for (const a of h.accounts ?? []) {
    if (a.frozen || !isAddress(a.programId)) continue;
    if (a.address === (await deriveAta(owner, h.mint, a.programId))) return a.raw;
  }
  return 0n;
}

export async function performPortfolio(ctx: PortfolioContext, owner: string, ip: string): Promise<PortfolioOutcome> {
  if (!isAddress(owner)) return { status: "invalid" };
  const nowMs = ctx.now();
  const cacheKey = `portfolio:v3:${owner}`;
  const cached = await ctx.repo.getCachedResponse(cacheKey, nowMs);
  if (cached) return { status: "ok", body: JSON.parse(cached) as PortfolioResponse, cached: true };

  const limited = await rateLimit(ctx, ip);
  if (limited !== null) return { status: "rate_limited", retryAfterSec: limited };

  const holdingsRes = await jupiter<HoldingsJson>(ctx, `/ultra/v1/holdings/${owner}`);
  if (!holdingsRes.ok) {
    console.error("portfolio holdings failed", holdingsRes.status);
    return { status: "error" };
  }
  const { lamports, tokens } = parseHoldings(holdingsRes.json);
  const wsol = tokens.find((t) => t.mint === WSOL_MINT);
  const spl = tokens.filter((t) => t.mint !== WSOL_MINT);
  const solRaw = lamports + (wsol?.raw ?? 0n);

  const priceMints = [WSOL_MINT, ...spl.map((t) => t.mint)].slice(0, PRICE_BATCH * MAX_PRICE_BATCHES);
  const prices = await fetchPrices(ctx, priceMints);
  if (!prices) {
    console.error("portfolio prices failed");
    return { status: "error" };
  }

  const priced: (Holding & { amount: number; priceUsd: number; valueUsd: number })[] = [];
  const unpriced: Holding[] = [];
  let dustCount = 0;
  for (const t of spl) {
    const price = prices.get(t.mint);
    if (price === undefined) {
      unpriced.push(t);
      continue;
    }
    const amount = uiAmount(t.raw, t.decimals);
    const valueUsd = amount * price;
    if (valueUsd < DUST_USD) dustCount++;
    else priced.push({ ...t, amount, priceUsd: price, valueUsd });
  }
  priced.sort((a, b) => b.valueUsd - a.valueUsd);
  const shown = priced.slice(0, MAX_ROWS);
  const hidden = priced.slice(MAX_ROWS);
  const toQuote = shown.filter((t) => !BASE_ASSETS.has(t.mint)).slice(0, MAX_QUOTES);
  const quoteSet = new Set(toQuote.map((t) => t.mint));

  const sinceIso = new Date(nowMs - VERDICT_WINDOW_MS).toISOString();
  const [meta, quotes, verdicts, walletPnl] = await Promise.all([
    fetchMeta(ctx, shown.map((t) => t.mint)),
    Promise.all(toQuote.map((t) => quoteExit(ctx, t))),
    ctx.repo.latestVerdicts(shown.map((t) => t.mint), sinceIso),
    fetchWalletPnl(ctx, owner),
  ]);
  const quoteByMint = new Map(toQuote.map((t, i) => [t.mint, quotes[i]!]));
  const verdictByMint = new Map(verdicts.map((v) => [v.mint, v]));

  const sellable = new Map(await Promise.all(shown.map(async (t) => [t.mint, await sellableRaw(owner, t)] as const)));
  const rows: PortfolioRow[] = shown.map((t) => {
    let exit: PortfolioRow["exit"];
    if (BASE_ASSETS.has(t.mint)) {
      exit = { status: "stable", returnUsd: round2(t.mint === USDC_MINT ? t.amount : t.valueUsd), lossPct: null, priceImpactPct: null };
    } else if (quoteSet.has(t.mint)) {
      const q = quoteByMint.get(t.mint)!;
      const lossPct = q.returnUsd === null ? null : ((t.valueUsd - q.returnUsd) / t.valueUsd) * 100;
      exit = {
        status: q.status,
        returnUsd: q.returnUsd === null ? null : round2(q.returnUsd),
        lossPct: lossPct === null ? null : Math.round(lossPct * 10) / 10,
        priceImpactPct: q.priceImpactPct === null ? null : Math.round(q.priceImpactPct * 100) / 100,
      };
    } else {
      exit = { status: "not_quoted", returnUsd: null, lossPct: null, priceImpactPct: null };
    }
    const flag = exit.status === "no_route" ? "cannot_sell" : exit.lossPct !== null && exit.lossPct > LOSS_FLAG_PCT ? "loss" : null;
    const v = verdictByMint.get(t.mint);
    const m = meta.get(t.mint);
    return {
      mint: t.mint,
      symbol: m?.symbol ?? null,
      name: m?.name ?? null,
      amount: t.amount,
      raw: t.raw.toString(),
      sellRaw: (sellable.get(t.mint) ?? 0n).toString(),
      priceUsd: t.priceUsd,
      valueUsd: round2(t.valueUsd),
      exit,
      flag,
      lastCheck: v ? { verdict: v.verdict, sizeUsd: v.sizeUsd, checkedAt: v.createdAt } : null,
      pnl: walletPnl.byMint.get(t.mint) ?? null,
      ...(BASE_ASSETS.has(t.mint) ? { baseAsset: BASE_ASSETS.get(t.mint) } : {}),
    };
  });

  let quotedValueUsd = 0;
  let exitUsd = 0;
  let notQuotedValueUsd = 0;
  let notQuotedCount = 0;
  for (const r of rows) {
    if (BASE_ASSETS.has(r.mint)) continue;
    if (r.exit.returnUsd !== null) {
      quotedValueUsd += r.valueUsd;
      exitUsd += r.exit.returnUsd;
    } else {
      notQuotedValueUsd += r.valueUsd;
      notQuotedCount++;
    }
  }
  const othersValue = hidden.reduce((s, t) => s + t.valueUsd, 0);
  notQuotedValueUsd += othersValue;
  notQuotedCount += hidden.length;

  const solPrice = prices.get(WSOL_MINT) ?? null;
  const solAmount = uiAmount(solRaw, 9);
  const body: PortfolioResponse = {
    owner,
    asOf: new Date(nowMs).toISOString(),
    totals: {
      quotedValueUsd: round2(quotedValueUsd),
      exitUsd: round2(exitUsd),
      lossPct: quotedValueUsd > 0 ? Math.round(((quotedValueUsd - exitUsd) / quotedValueUsd) * 1000) / 10 : null,
      notQuotedValueUsd: round2(notQuotedValueUsd),
      notQuotedCount,
    },
    pnl: walletPnl.summary,
    sol: solRaw > 0n ? { amount: solAmount, priceUsd: solPrice, valueUsd: solPrice === null ? null : round2(solAmount * solPrice) } : null,
    rows,
    others: { count: hidden.length, valueUsd: round2(othersValue) },
    unpriced: {
      count: unpriced.length,
      beyondPriceCap: Math.max(0, spl.length - (priceMints.length - 1)),
      mints: unpriced.slice(0, MAX_UNPRICED_LISTED).map((t) => ({ mint: t.mint, amount: uiAmount(t.raw, t.decimals) })),
    },
    dustCount,
    attribution: PORTFOLIO_ATTRIBUTION,
  };
  await ctx.repo.putCachedResponse(cacheKey, JSON.stringify(body), nowMs + PORTFOLIO_CACHE_TTL_MS);
  await ctx.repo.bumpCounter("portfolio_checks").catch(() => {});
  return { status: "ok", body, cached: false };
}
