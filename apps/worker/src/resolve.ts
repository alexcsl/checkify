import { decodeEntities } from "@checkify/data";
import { MINT_PATTERN, rateLimitKey, sha256Hex } from "./check.ts";
import type { Env } from "./env.ts";
import type { Repo } from "./repo.ts";

const CG_ONCHAIN = "https://pro-api.coingecko.com/api/v3/onchain";
const WSOL = "So11111111111111111111111111111111111111112";
const SOL_ALIASES = new Set(["sol", "wsol", "solana"]);
const QUOTE_MINTS = new Set([
  WSOL,
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);
const MAX_QUERY = 300;
const MAX_MATCHES = 6;
export const RESOLVE_CACHE_MS = 10 * 60_000;
export const RESOLVE_LIMIT_PER_MINUTE = 30;
export const RESOLVE_GLOBAL_PER_MINUTE = 120;
export const RESOLVE_GLOBAL_PER_DAY = 3000;
const ADDRESS_IN_TEXT = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

export interface ResolveMatch {
  mint: string;
  symbol: string;
  name: string;
  reserveUsd: number;
  dex: string;
  listed: boolean;
}

export type ParsedQuery =
  | { kind: "mint"; mint: string }
  | { kind: "address"; address: string }
  | { kind: "search"; text: string }
  | { kind: "invalid" };

export type ResolveBody = { mint: string; via: "mint" | "pool" } | { matches: ResolveMatch[] };

export type ResolveOutcome =
  | { status: "ok"; body: ResolveBody; cached: boolean }
  | { status: "invalid" }
  | { status: "not_found" }
  | { status: "rate_limited"; retryAfterSec: number }
  | { status: "error" };

export interface ResolveContext {
  env: Pick<Env, "COINGECKO_API_KEY">;
  repo: Repo;
  now: () => number;
  fetch?: typeof fetch;
}

function lastAddress(text: string): string | null {
  const found = text.match(ADDRESS_IN_TEXT);
  return found?.at(-1) ?? null;
}

export function parseQuery(raw: string): ParsedQuery {
  const q = raw.trim();
  if (!q || q.length > MAX_QUERY) return { kind: "invalid" };
  if (MINT_PATTERN.test(q)) return { kind: "address", address: q };

  let url: URL | null = null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(q)) {
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(q) ? q : `https://${q}`);
    } catch {
      return { kind: "invalid" };
    }
  }
  if (url) {
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    const parts = url.pathname.split("/").filter(Boolean);
    const after = (seg: string) => {
      const i = parts.indexOf(seg);
      const v = i >= 0 ? parts[i + 1] : undefined;
      return v && MINT_PATTERN.test(v) ? v : null;
    };
    if (/^0x[0-9a-f]+$/i.test(parts.at(-1) ?? "")) return { kind: "invalid" };
    if (host === "pump.fun" || host.endsWith(".pump.fun")) {
      const m = after("coin") ?? (parts[0] && MINT_PATTERN.test(parts[0]) ? parts[0] : null);
      return m ? { kind: "mint", mint: m } : { kind: "invalid" };
    }
    if (host === "birdeye.so" || host === "solscan.io" || host === "solana.fm" || host === "rugcheck.xyz") {
      const m = after("token") ?? after("tokens") ?? after("address");
      if (m) return { kind: "mint", mint: m };
    }
    if (host === "gmgn.ai") {
      const m = after("token");
      if (m) return { kind: "mint", mint: m };
    }
    if (host === "jup.ag" || host.endsWith(".jup.ag")) {
      const pair = parts.find((p) => p.includes("-"));
      const out = pair?.split("-").at(-1);
      if (out && MINT_PATTERN.test(out) && out !== WSOL) return { kind: "mint", mint: out };
      const m = after("tokens");
      if (m) return { kind: "mint", mint: m };
    }
    if (host === "dexscreener.com") {
      const id = parts[0] === "solana" ? parts[1] : null;
      return id && MINT_PATTERN.test(id) ? { kind: "address", address: id } : { kind: "invalid" };
    }
    if (host === "geckoterminal.com") {
      const pool = after("pools");
      if (pool) return { kind: "address", address: pool };
    }
    const any = lastAddress(url.pathname + url.search);
    return any ? { kind: "address", address: any } : { kind: "invalid" };
  }

  const text = q.replace(/^\$/, "");
  if (SOL_ALIASES.has(text.toLowerCase())) return { kind: "mint", mint: WSOL };
  if (/^[\p{L}\p{N} ._\-]{1,40}$/u.test(text)) return { kind: "search", text };
  const any = lastAddress(q);
  return any ? { kind: "address", address: any } : { kind: "invalid" };
}

function sideMint(pool: any): string | null {
  const id = (rel: string) => String(pool?.relationships?.[rel]?.data?.id ?? "").replace(/^solana_/, "");
  const base = id("base_token");
  const quote = id("quote_token");
  const mint = QUOTE_MINTS.has(base) && !QUOTE_MINTS.has(quote) ? quote : base;
  return MINT_PATTERN.test(mint) ? mint : null;
}

export function parseSearch(json: any, query = ""): ResolveMatch[] {
  const tokens = new Map<string, { symbol: string; name: string; listed: boolean }>();
  for (const t of Array.isArray(json?.included) ? json.included : []) {
    const a = t?.attributes;
    if (a?.address) tokens.set(String(a.address), { symbol: decodeEntities(String(a.symbol ?? "")), name: decodeEntities(String(a.name ?? "")), listed: Boolean(a.coingecko_coin_id) });
  }
  const best = new Map<string, ResolveMatch>();
  for (const p of Array.isArray(json?.data) ? json.data : []) {
    const mint = sideMint(p);
    if (!mint || QUOTE_MINTS.has(mint)) continue;
    const reserveUsd = Number(p?.attributes?.reserve_in_usd) || 0;
    const prev = best.get(mint);
    if (prev && prev.reserveUsd >= reserveUsd) continue;
    const meta = tokens.get(mint);
    const [baseName = ""] = decodeEntities(String(p?.attributes?.name ?? "")).split(" / ");
    best.set(mint, {
      mint,
      symbol: meta?.symbol || baseName,
      name: meta?.name || baseName,
      reserveUsd: Math.round(reserveUsd),
      dex: String(p?.relationships?.dex?.data?.id ?? ""),
      listed: meta?.listed ?? false,
    });
  }
  const q = query.toLowerCase();
  const exact = (m: ResolveMatch) => Number(q !== "" && m.symbol.toLowerCase() === q);
  return [...best.values()]
    .sort((a, b) => Number(b.listed) - Number(a.listed) || exact(b) - exact(a) || b.reserveUsd - a.reserveUsd)
    .slice(0, MAX_MATCHES);
}

async function cg(ctx: ResolveContext, path: string): Promise<{ status: number; json: any }> {
  const res = await (ctx.fetch ?? fetch)(`${CG_ONCHAIN}${path}`, {
    headers: { "x-cg-pro-api-key": ctx.env.COINGECKO_API_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  return { status: res.status, json: res.ok ? await res.json() : null };
}

async function lookup(ctx: ResolveContext, parsed: ParsedQuery): Promise<ResolveBody | null> {
  if (parsed.kind === "address") {
    const { status, json } = await cg(ctx, `/networks/solana/pools/${parsed.address}`);
    if (status === 404) return { mint: parsed.address, via: "mint" };
    if (!json) throw new Error(`pool lookup ${status}`);
    const mint = sideMint(json.data);
    return mint ? { mint, via: "pool" } : null;
  }
  if (parsed.kind === "search") {
    const { status, json } = await cg(
      ctx,
      `/search/pools?query=${encodeURIComponent(parsed.text)}&network=solana&include=base_token,quote_token&page=1`,
    );
    if (!json) throw new Error(`search ${status}`);
    const matches = parseSearch(json, parsed.text);
    return matches.length ? { matches } : null;
  }
  return null;
}

export async function performResolve(ctx: ResolveContext, raw: string, ip: string): Promise<ResolveOutcome> {
  const parsed = parseQuery(raw);
  if (parsed.kind === "invalid") return { status: "invalid" };
  if (parsed.kind === "mint") return { status: "ok", body: { mint: parsed.mint, via: "mint" }, cached: false };

  const nowMs = ctx.now();
  const key = `resolve:v2:${parsed.kind === "address" ? parsed.address : parsed.text.toLowerCase()}`;
  const hit = await ctx.repo.getCachedResponse(key, nowMs);
  if (hit) {
    const body = JSON.parse(hit) as ResolveBody | null;
    return body ? { status: "ok", body, cached: true } : { status: "not_found" };
  }

  const window = Math.floor(nowMs / 60_000);
  const client = await sha256Hex(rateLimitKey(ip));
  const retryAfterSec = (window + 1) * 60 - Math.floor(nowMs / 1000);
  if ((await ctx.repo.countHit(`${client}:resolve`, window)) > RESOLVE_LIMIT_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
  if ((await ctx.repo.countHit("resolve-global", window)) > RESOLVE_GLOBAL_PER_MINUTE) return { status: "rate_limited", retryAfterSec };
  const day = Math.floor(window / 1440);
  if ((await ctx.repo.countHit(`resolve-global-day:${day}`, (day + 1) * 1440)) > RESOLVE_GLOBAL_PER_DAY) {
    return { status: "rate_limited", retryAfterSec: (day + 1) * 86_400 - Math.floor(nowMs / 1000) };
  }

  let body: ResolveBody | null;
  try {
    body = await lookup(ctx, parsed);
  } catch {
    return { status: "error" };
  }
  await ctx.repo.putCachedResponse(key, JSON.stringify(body), nowMs + RESOLVE_CACHE_MS);
  return body ? { status: "ok", body, cached: false } : { status: "not_found" };
}
