import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { RESOLVE_GLOBAL_PER_MINUTE, RESOLVE_LIMIT_PER_MINUTE, parseQuery, parseSearch, performResolve } from "../src/resolve.ts";
import { memoryRepo } from "./helpers.ts";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const POOL = "6oFWm7KPLfxnwMb3z5xwBoXNSPP3JJyirAPqPSiVcnsp";
const WSOL = "So11111111111111111111111111111111111111112";
const env = { COINGECKO_API_KEY: "k" };
const NOW = Date.parse("2026-12-05T12:00:00Z");

function pool(base: string, quote: string, reserve: string, name = "Bonk / SOL") {
  return {
    attributes: { name, reserve_in_usd: reserve, address: POOL },
    relationships: {
      base_token: { data: { id: `solana_${base}` } },
      quote_token: { data: { id: `solana_${quote}` } },
      dex: { data: { id: "orca" } },
    },
  };
}

function fakeFetch(seen: string[] = []): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    seen.push(url);
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (url.includes(`/pools/${POOL}`)) return json({ data: pool(WSOL, BONK, "1000", "SOL / Bonk") });
    if (url.includes("/networks/solana/pools/")) return json({ errors: [{ status: "404" }] }, 404);
    if (url.includes("/search/pools") && url.includes("query=bonk")) {
      return json({
        data: [pool(BONK, WSOL, "100"), pool(BONK, WSOL, "5000"), pool(WSOL, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "9")],
        included: [{ id: `solana_${BONK}`, attributes: { address: BONK, symbol: "Bonk", name: "Bonk" } }],
      });
    }
    if (url.includes("/search/pools")) return json({ data: [] });
    return new Response("{}", { status: 500 });
  };
}

describe("parseQuery", () => {
  it("reads mints, links and tickers", () => {
    expect(parseQuery(` ${BONK} `)).toEqual({ kind: "mint", mint: BONK });
    expect(parseQuery(`https://pump.fun/coin/${BONK}?ref=x`)).toEqual({ kind: "mint", mint: BONK });
    expect(parseQuery(`pump.fun/coin/${BONK}`)).toEqual({ kind: "mint", mint: BONK });
    expect(parseQuery(`https://birdeye.so/token/${BONK}?chain=solana`)).toEqual({ kind: "mint", mint: BONK });
    expect(parseQuery(`https://solscan.io/token/${BONK}`)).toEqual({ kind: "mint", mint: BONK });
    expect(parseQuery(`https://jup.ag/swap/SOL-${BONK}`)).toEqual({ kind: "mint", mint: BONK });
    expect(parseQuery(`https://dexscreener.com/solana/${POOL}`)).toEqual({ kind: "address", address: POOL });
    expect(parseQuery(`https://www.geckoterminal.com/solana/pools/${POOL}`)).toEqual({ kind: "address", address: POOL });
    expect(parseQuery("$BONK")).toEqual({ kind: "search", text: "BONK" });
    expect(parseQuery("dog wif hat")).toEqual({ kind: "search", text: "dog wif hat" });
  });

  it("rejects empty, other-chain and junk input", () => {
    expect(parseQuery("  ").kind).toBe("invalid");
    expect(parseQuery("https://dexscreener.com/ethereum/0x1234abcd").kind).toBe("invalid");
    expect(parseQuery("https://pump.fun/board").kind).toBe("invalid");
    expect(parseQuery("<script>").kind).toBe("invalid");
    expect(parseQuery("a".repeat(400)).kind).toBe("invalid");
  });
});

describe("parseSearch", () => {
  it("keeps the deepest pool per mint and drops quote tokens", () => {
    const res = parseSearch({
      data: [pool(BONK, WSOL, "100"), pool(BONK, WSOL, "5000")],
      included: [{ attributes: { address: BONK, symbol: "Bonk", name: "Bonk" } }],
    });
    expect(res).toEqual([{ mint: BONK, symbol: "Bonk", name: "Bonk", reserveUsd: 5000, dex: "orca", listed: false }]);
  });

  it("ranks the coin CoinGecko lists above a deeper lookalike with the same name", () => {
    const FAKE = "BonkUg9t46HnxF4erZzmnB4Ae6oEcDS4V66zqUoUhwWY";
    const res = parseSearch({
      data: [pool(FAKE, WSOL, "1704254"), pool(BONK, WSOL, "173653")],
      included: [
        { attributes: { address: FAKE, symbol: "Bonk", name: "Bonk", coingecko_coin_id: null } },
        { attributes: { address: BONK, symbol: "Bonk", name: "Bonk", coingecko_coin_id: "bonk" } },
      ],
    });
    expect(res.map((m) => [m.mint, m.listed])).toEqual([[BONK, true], [FAKE, false]]);
  });
});

describe("performResolve", () => {
  const ctx = (seen: string[] = []) => ({ env, repo: memoryRepo(), now: () => NOW, fetch: fakeFetch(seen) });

  it("returns a mint without any upstream call", async () => {
    const seen: string[] = [];
    const out = await performResolve(ctx(seen), BONK, "1.1.1.1");
    expect(out).toMatchObject({ status: "ok", body: { mint: BONK } });
    expect(seen).toHaveLength(0);
  });

  it("maps a DexScreener pair to its token and caches it", async () => {
    const seen: string[] = [];
    const c = ctx(seen);
    const out = await performResolve(c, `https://dexscreener.com/solana/${POOL}`, "1.1.1.1");
    expect(out).toEqual({ status: "ok", body: { mint: BONK, via: "pool" }, cached: false });
    const again = await performResolve(c, `https://dexscreener.com/solana/${POOL}`, "1.1.1.1");
    expect(again).toMatchObject({ cached: true });
    expect(seen).toHaveLength(1);
  });

  it("treats an address that is not a pool as a mint", async () => {
    const out = await performResolve(ctx(), `https://dexscreener.com/solana/${BONK}`, "1.1.1.1");
    expect(out).toMatchObject({ status: "ok", body: { mint: BONK, via: "mint" } });
  });

  it("searches tickers and reports no match", async () => {
    expect(await performResolve(ctx(), "bonk", "1.1.1.1")).toMatchObject({
      status: "ok",
      body: { matches: [{ mint: BONK, reserveUsd: 5000 }] },
    });
    expect(await performResolve(ctx(), "zzzz", "1.1.1.1")).toEqual({ status: "not_found" });
  });

  it("rate limits uncached lookups per client", async () => {
    const c = ctx();
    let last;
    for (let i = 0; i <= RESOLVE_LIMIT_PER_MINUTE; i++) last = await performResolve(c, `ticker${i}`, "2.2.2.2");
    expect(last).toMatchObject({ status: "rate_limited" });
  });

  it("caps uncached lookups across all clients", async () => {
    const c = ctx();
    let last;
    for (let i = 0; i <= RESOLVE_GLOBAL_PER_MINUTE; i++) last = await performResolve(c, `ticker${i}`, `10.0.${i % 250}.${Math.floor(i / 250)}`);
    expect(last).toMatchObject({ status: "rate_limited" });
  });
});

describe("GET /resolve", () => {
  it("serves resolve results with CORS", async () => {
    const app = createApp({ repo: () => memoryRepo(), fetch: fakeFetch(), now: () => NOW });
    const res = await app.request(`/resolve?q=${encodeURIComponent(`https://pump.fun/coin/${BONK}`)}`, {}, env as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toEqual({ mint: BONK, via: "mint" });
    expect((await app.request("/resolve?q=", {}, env as never)).status).toBe(400);
  });
});
