import { describe, expect, it } from "vitest";
import { getAddressDecoder } from "@solana/addresses";
import { createApp } from "../src/app.ts";
import {
  MAX_QUOTES, META_BATCH, PORTFOLIO_GLOBAL_PER_DAY, PORTFOLIO_LIMIT_PER_DAY, PORTFOLIO_LIMIT_PER_MINUTE, PRICE_BATCH, USDT_MINT, parseHoldings,
  sellableRaw,
} from "../src/portfolio.ts";
import type { PortfolioResponse } from "../src/portfolio.ts";
import { TOKEN_PROGRAM, USDC_MINT, WSOL_MINT, deriveAta } from "../src/swap.ts";
import { BONK, memoryRepo, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const OWNER = "GsbwXfJraMomNxBcjYLcG3mxkBUiyWXAB32fGbSMQRdW";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const RUG = "FhMxWnZts95ViF8hgzwvomydAiLP9qfgZHyGRnvkNia5";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const mintN = (n: number) => {
  const bytes = new Uint8Array(32);
  bytes[0] = 7;
  bytes[30] = (n >> 8) & 0xff;
  bytes[31] = n & 0xff;
  return getAddressDecoder().decode(bytes) as string;
};

interface Holding { mint: string; raw: string; decimals: number; programId?: string; frozen?: boolean }
interface Market { holdings: Holding[]; lamports?: string; prices: Record<string, number | null>; outUsd?: Record<string, number | "no_route"> }

function account(h: Holding) {
  return { account: mintN(9999), amount: h.raw, decimals: h.decimals, programId: h.programId ?? "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", isFrozen: h.frozen === true };
}

function fakeFetch(market: Market, calls: string[], fail: { holdings?: number; prices?: number; pnl?: number } = {}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/ultra/v1/holdings/")) {
      if (fail.holdings) return json({ error: "x" }, fail.holdings);
      const tokens: Record<string, unknown[]> = {};
      for (const h of market.holdings) (tokens[h.mint] ??= []).push(account(h));
      return json({ amount: market.lamports ?? "0", tokens });
    }
    if (url.includes("/onchain/simple/networks/solana/token_price/")) {
      expect((init?.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe("test-key");
      if (fail.prices) return json({}, fail.prices);
      const mints = url.split("/token_price/")[1]!.split(",");
      const token_prices: Record<string, string | null> = {};
      for (const m of mints) token_prices[m] = market.prices[m] === undefined || market.prices[m] === null ? null : String(market.prices[m]);
      return json({ data: { attributes: { token_prices } } });
    }
    if (url.includes("/onchain/networks/solana/tokens/multi/")) {
      const mints = url.split("/multi/")[1]!.split(",");
      return json({ data: mints.map((m) => ({ attributes: { address: m, symbol: `S${m.slice(0, 3)}`, name: `Name ${m.slice(0, 3)}` } })) });
    }
    if (url.includes("/onchain/wallets/") && url.includes("/pnl")) {
      if (fail.pnl) return json({}, fail.pnl);
      return json({
        data: {
          attributes: {
            total_realized_pnl_usd: "120.45",
            total_unrealized_pnl_usd: "-45.2",
            total_tokens: 4,
            token_stats: [{ address: JUP, realized_pnl_usd: "80.1", unrealized_pnl_usd: "15.5" }],
          },
        },
      });
    }
    if (url.includes("/swap/v1/quote")) {
      const mint = new URL(url).searchParams.get("inputMint")!;
      const out = market.outUsd?.[mint];
      if (out === "no_route") return json({ error: "The token is not tradable", errorCode: "TOKEN_NOT_TRADABLE" }, 400);
      return json({ outAmount: String(Math.round((out ?? 0) * 1e6)), priceImpactPct: "0.01" });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
}

function setup(market: Market, fail: { holdings?: number; prices?: number; pnl?: number } = {}, env = testEnv) {
  const repo = memoryRepo();
  const calls: string[] = [];
  const clock = { now: NOW };
  const app = createApp({ repo: () => repo, now: () => clock.now, fetch: fakeFetch(market, calls, fail) });
  const get = (owner = OWNER, ip = "1.1.1.1") =>
    app.request(`/portfolio?owner=${encodeURIComponent(owner)}`, { headers: { "cf-connecting-ip": ip } }, env);
  return { repo, calls, clock, get };
}

const basic: Market = {
  lamports: "2000000000",
  holdings: [
    { mint: BONK, raw: "100000000000", decimals: 5 },
    { mint: JUP, raw: "500000000", decimals: 6, programId: TOKEN_2022 },
    { mint: JUP, raw: "500000000", decimals: 6 },
    { mint: RUG, raw: "1000000000000", decimals: 9 },
    { mint: USDC_MINT, raw: "25000000", decimals: 6 },
    { mint: WSOL_MINT, raw: "500000000", decimals: 9 },
    { mint: mintN(1), raw: "0", decimals: 6 },
    { mint: mintN(2), raw: "1", decimals: 6 },
    { mint: mintN(3), raw: "5000000", decimals: 6 },
  ],
  prices: { [BONK]: 0.00002, [JUP]: 0.5, [RUG]: 0.2, [USDC_MINT]: 1, [WSOL_MINT]: 200, [mintN(2)]: 1 },
  outUsd: { [BONK]: 19.8, [JUP]: 499, [RUG]: "no_route" },
};

describe("parseHoldings", () => {
  it("sums accounts per mint across SPL Token and Token-2022 and skips zero balances", () => {
    const { lamports, tokens } = parseHoldings({
      amount: "123",
      tokens: {
        [JUP]: [{ amount: "5", decimals: 6 }, { amount: "7", decimals: 6 }],
        [BONK]: [{ amount: "0", decimals: 5 }],
        [RUG]: [{ amount: "bad", decimals: 9 }],
      },
    });
    expect(lamports).toBe(123n);
    expect(tokens).toEqual([{ mint: JUP, raw: 12n, decimals: 6, accounts: [] }]);
  });
});

describe("sellableRaw", () => {
  it("counts only the unfrozen associated token account, per token program", async () => {
    const ata = await deriveAta(OWNER, JUP, TOKEN_2022);
    const other = await deriveAta(OWNER, JUP, TOKEN_PROGRAM);
    const h = (frozen: boolean) => ({
      mint: JUP,
      raw: 12n,
      decimals: 6,
      accounts: [
        { address: mintN(9999), raw: 5n, programId: TOKEN_PROGRAM, frozen: false },
        { address: other, raw: 3n, programId: TOKEN_2022, frozen: false },
        { address: ata, raw: 7n, programId: TOKEN_2022, frozen },
      ],
    });
    expect(await sellableRaw(OWNER, h(false))).toBe(7n);
    expect(await sellableRaw(OWNER, h(true))).toBe(0n);
    expect(await sellableRaw(OWNER, { mint: JUP, raw: 12n, decimals: 6 })).toBe(0n);
  });
});

describe("GET /portfolio", () => {
  it("rejects a missing or malformed owner without any upstream call", async () => {
    const { get, calls } = setup(basic);
    for (const owner of ["", "not-a-key", "0".repeat(44), `${OWNER}x`]) {
      const res = await get(owner);
      expect(res.status, owner).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_owner" });
    }
    expect(calls).toHaveLength(0);
  });

  it("values holdings, quotes the exit and flags tokens that cannot be sold", async () => {
    const { get } = setup(basic);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = (await res.json()) as PortfolioResponse;

    expect(body.rows.map((r) => r.mint)).toEqual([JUP, RUG, USDC_MINT, BONK]);
    const jup = body.rows[0]!;
    expect(jup.amount).toBe(1000);
    expect(jup.valueUsd).toBe(500);
    expect(jup.exit).toMatchObject({ status: "quoted", returnUsd: 499, lossPct: 0.2 });
    expect(jup.flag).toBeNull();
    expect(jup.symbol).toBe(`S${JUP.slice(0, 3)}`);

    const rug = body.rows[1]!;
    expect(rug.exit).toMatchObject({ status: "no_route", returnUsd: 0, lossPct: 100 });
    expect(rug.flag).toBe("cannot_sell");

    expect(body.rows[2]!.exit).toMatchObject({ status: "stable", returnUsd: 25 });
    expect(body.rows[2]!.baseAsset).toBe("USDC");
    expect(jup.baseAsset).toBeUndefined();
    const bonk = body.rows[3]!;
    expect(bonk.exit.lossPct).toBe(1);
    expect(bonk.flag).toBeNull();

    expect(body.totals).toEqual({ quotedValueUsd: 720, exitUsd: 518.8, lossPct: 27.9, notQuotedValueUsd: 0, notQuotedCount: 0 });
    expect(body.pnl).toEqual({ realizedUsd: 120.45, unrealizedUsd: -45.2, totalTokens: 4, endpoint: "/onchain/wallets/{wallet_address}/pnl" });
    expect(jup.pnl).toEqual({ realizedUsd: 80.1, unrealizedUsd: 15.5 });
    expect(body.sol).toEqual({ amount: 2.5, priceUsd: 200, valueUsd: 500 });
    expect(body.dustCount).toBe(1);
    expect(body.unpriced.count).toBe(1);
    expect(body.unpriced.mints[0]!.mint).toBe(mintN(3));
    expect(body.attribution.prices.text).toBe("Powered by CoinGecko");
    expect(body.attribution.quotes.text).toBe("Exit quotes from Jupiter");
  });

  it("treats USDT as a base asset without quoting its exit", async () => {
    const holdings = [...basic.holdings, { mint: USDT_MINT, raw: "40000000", decimals: 6 }];
    const { get, calls } = setup({ ...basic, holdings, prices: { ...basic.prices, [USDT_MINT]: 1 } });
    const body = (await (await get()).json()) as PortfolioResponse;
    const usdt = body.rows.find((r) => r.mint === USDT_MINT)!;
    expect(usdt.baseAsset).toBe("USDT");
    expect(usdt.exit).toMatchObject({ status: "stable", returnUsd: 40 });
    expect(usdt.flag).toBeNull();
    expect(calls.some((u) => u.includes("/swap/v1/quote") && u.includes(`inputMint=${USDT_MINT}`))).toBe(false);
  });

  it("leaves USDC, USDT and wrapped SOL rows out of the quoted and exit totals", async () => {
    const holdings = [
      { mint: JUP, raw: "1000000000", decimals: 6 },
      { mint: USDC_MINT, raw: "25000000", decimals: 6 },
      { mint: USDT_MINT, raw: "40000000", decimals: 6 },
    ];
    const { get } = setup({ holdings, prices: { [JUP]: 0.5, [USDC_MINT]: 1, [USDT_MINT]: 1, [WSOL_MINT]: 200 }, outUsd: { [JUP]: 499 } });
    const body = (await (await get()).json()) as PortfolioResponse;
    expect(body.rows.map((r) => r.mint)).toEqual([JUP, USDT_MINT, USDC_MINT]);
    expect(body.totals).toEqual({ quotedValueUsd: 500, exitUsd: 499, lossPct: 0.2, notQuotedValueUsd: 0, notQuotedCount: 0 });
  });

  it("quotes only the unfrozen balance and marks a fully frozen holding cannot_sell without a quote", async () => {
    const holdings = [
      { mint: JUP, raw: "600000000", decimals: 6 },
      { mint: JUP, raw: "400000000", decimals: 6, programId: TOKEN_2022, frozen: true },
      { mint: BONK, raw: "100000000000", decimals: 5, frozen: true },
    ];
    const { get, calls } = setup({ holdings, prices: { [JUP]: 0.5, [BONK]: 0.00002, [WSOL_MINT]: 200 }, outUsd: { [JUP]: 299, [BONK]: 19.8 } });
    const body = (await (await get()).json()) as PortfolioResponse;
    const quotes = calls.filter((u) => u.includes("/swap/v1/quote"));
    expect(quotes).toHaveLength(1);
    expect(new URL(quotes[0]!).searchParams.get("amount")).toBe("600000000");
    const jup = body.rows.find((r) => r.mint === JUP)!;
    expect(jup.exit).toEqual({ status: "quoted", returnUsd: 299, lossPct: 40.2, priceImpactPct: 1 });
    expect(jup.flag).toBe("loss");
    const bonk = body.rows.find((r) => r.mint === BONK)!;
    expect(bonk.exit).toEqual({ status: "no_route", returnUsd: 0, lossPct: 100, priceImpactPct: null });
    expect(bonk.flag).toBe("cannot_sell");
    expect(body.totals).toEqual({ quotedValueUsd: 520, exitUsd: 299, lossPct: 42.5, notQuotedValueUsd: 0, notQuotedCount: 0 });
  });

  it("flags a quoted loss over 15%", async () => {
    const { get } = setup({ ...basic, outUsd: { ...basic.outUsd, [JUP]: 400 } });
    const body = (await (await get()).json()) as PortfolioResponse;
    expect(body.rows[0]!.exit.lossPct).toBe(20);
    expect(body.rows[0]!.flag).toBe("loss");
  });

  it("batches prices by 100, caps quotes at 15 and stays within the subrequest budget", async () => {
    const holdings: Holding[] = [];
    const prices: Record<string, number> = { [WSOL_MINT]: 200 };
    const outUsd: Record<string, number> = {};
    for (let i = 0; i < 260; i++) {
      const m = mintN(100 + i);
      holdings.push({ mint: m, raw: String(1_000_000 * (i + 1)), decimals: 6 });
      prices[m] = 1;
      outUsd[m] = (i + 1) * 0.9;
    }
    const { get, calls } = setup({ holdings, prices, outUsd });
    const body = (await (await get()).json()) as PortfolioResponse;

    const priceCalls = calls.filter((u) => u.includes("/token_price/"));
    expect(priceCalls).toHaveLength(2);
    expect(priceCalls[0]!.split("/token_price/")[1]!.split(",")).toHaveLength(PRICE_BATCH);
    expect(priceCalls[0]).toContain(WSOL_MINT);
    expect(calls.filter((u) => u.includes("/swap/v1/quote"))).toHaveLength(MAX_QUOTES);
    const metaCalls = calls.filter((u) => u.includes("/tokens/multi/"));
    expect(metaCalls).toHaveLength(2);
    for (const u of metaCalls) expect(u.split("/tokens/multi/")[1]!.split(",").length).toBeLessThanOrEqual(META_BATCH);
    expect(calls.filter((u) => u.includes("/pnl"))).toHaveLength(1);
    expect(calls.length).toBe(1 + 2 + 2 + 1 + MAX_QUOTES);

    expect(body.rows).toHaveLength(50);
    expect(body.rows[0]!.valueUsd).toBe(199);
    expect(body.rows.slice(0, MAX_QUOTES).every((r) => r.exit.status === "quoted")).toBe(true);
    expect(body.rows.slice(MAX_QUOTES).every((r) => r.exit.status === "not_quoted")).toBe(true);
    expect(body.others.count).toBe(199 - 50);
    expect(body.unpriced.count).toBe(61);
    expect(body.unpriced.beyondPriceCap).toBe(61);
    expect(body.totals.notQuotedCount).toBe(199 - MAX_QUOTES);
  });

  it("uses the keyless Jupiter host first and the keyed host only when it fails", async () => {
    const keyed = { ...testEnv, JUPITER_API_KEY: "jup-key" } as typeof testEnv;
    const ok = setup(basic, {}, keyed);
    expect((await ok.get()).status).toBe(200);
    expect(ok.calls.some((u) => u.startsWith("https://lite-api.jup.ag/ultra/v1/holdings/"))).toBe(true);
    expect(ok.calls.some((u) => u.startsWith("https://api.jup.ag/"))).toBe(false);

    const down = setup(basic, { holdings: 503 }, keyed);
    expect((await down.get()).status).toBe(502);
    expect(down.calls).toEqual([
      `https://lite-api.jup.ag/ultra/v1/holdings/${OWNER}`,
      `https://api.jup.ag/ultra/v1/holdings/${OWNER}`,
    ]);
  });

  it("joins the latest verdict from the last 24 hours for each mint", async () => {
    const { get, repo } = setup(basic);
    const row = (mint: string, verdict: string, createdAt: string) => ({
      mint, sizeUsd: 500, verdict, confidence: "high", engineVersion: "1", policyVersion: "1", snapshotHash: "h",
      resultJson: "{}", priceUsd: null, topPoolAddress: null, topPoolReserveUsd: null, createdAt,
    });
    await repo.insertCheck(row(JUP, "caution", "2026-12-10T08:00:00.000Z"));
    await repo.insertCheck(row(JUP, "holds", "2026-12-10T10:00:00.000Z"));
    await repo.insertCheck({ ...row(RUG, "fails", "2026-12-10T11:00:00.000Z"), source: "cohort" });
    await repo.insertCheck(row(BONK, "holds", "2026-12-09T11:00:00.000Z"));
    const body = (await (await get()).json()) as PortfolioResponse;
    const byMint = new Map(body.rows.map((r) => [r.mint, r.lastCheck]));
    expect(byMint.get(JUP)).toEqual({ verdict: "holds", sizeUsd: 500, checkedAt: "2026-12-10T10:00:00.000Z" });
    expect(byMint.get(RUG)?.verdict).toBe("fails");
    expect(byMint.get(BONK)).toBeNull();
    expect(byMint.get(USDC_MINT)).toBeNull();
  });

  it("caches per owner for 60 seconds", async () => {
    const { get, calls, clock, repo } = setup(basic);
    expect((await get()).headers.get("x-checkify-cache")).toBe("miss");
    const n = calls.length;
    expect((await get(OWNER, "2.2.2.2")).headers.get("x-checkify-cache")).toBe("hit");
    expect(calls).toHaveLength(n);
    expect(repo.counters.get("portfolio_checks")).toBe(1);
    clock.now += 61_000;
    expect((await get()).headers.get("x-checkify-cache")).toBe("miss");
    expect(repo.counters.get("portfolio_checks")).toBe(2);
  });

  it("rate limits per client per minute and per day", async () => {
    const owners = Array.from({ length: 40 }, (_, i) => mintN(5000 + i));
    const { get, clock } = setup(basic);
    for (let i = 0; i < PORTFOLIO_LIMIT_PER_MINUTE; i++) expect((await get(owners[i])).status).toBe(200);
    const limited = await get(owners[10]);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await get(owners[11], "9.9.9.9")).status).toBe(200);

    let ok = PORTFOLIO_LIMIT_PER_MINUTE;
    let idx = 12;
    while (ok < PORTFOLIO_LIMIT_PER_DAY) {
      clock.now += 60_000;
      for (let i = 0; i < PORTFOLIO_LIMIT_PER_MINUTE && ok < PORTFOLIO_LIMIT_PER_DAY; i++, ok++) {
        expect((await get(owners[idx++ % owners.length])).status).toBe(200);
      }
    }
    clock.now += 60_000;
    const daily = await get(mintN(7000));
    expect(daily.status).toBe(429);
    expect(Number(daily.headers.get("retry-after"))).toBeGreaterThan(60);
  });

  it("caps uncached portfolio checks across all clients per day", async () => {
    const { repo, get, calls } = setup(basic);
    const day = Math.floor(NOW / 86_400_000);
    for (let i = 0; i < PORTFOLIO_GLOBAL_PER_DAY; i++) await repo.countHit(`portfolio-global-day:${day}`, (day + 1) * 1440);
    const res = await get(OWNER, "7.7.7.7");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(60);
    expect(calls).toHaveLength(0);
  });

  it("returns 502 when holdings or prices are unavailable, and degrades cleanly when wallet PnL fails", async () => {
    expect((await setup(basic, { holdings: 500 }).get()).status).toBe(502);
    expect((await setup(basic, { prices: 500 }).get()).status).toBe(502);
    const pnlDown = await setup(basic, { pnl: 500 }).get();
    expect(pnlDown.status).toBe(200);
    expect(((await pnlDown.json()) as PortfolioResponse).pnl).toBeNull();
  });
});
