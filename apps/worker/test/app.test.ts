import { describe, expect, it } from "vitest";
import type { DataDeps, MarketSnapshot } from "@checkify/core";
import { fetchSnapshot as fetchReplay } from "@checkify/data/node";
import { createApp } from "../src/app.ts";
import { CLIENT_LIMIT_PER_DAY, GLOBAL_LIMIT_PER_MINUTE, RATE_LIMIT_PER_MINUTE, rateLimitKey } from "../src/check.ts";
import { BONK, fixtureDir, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");

function setup(over: { snapshot?: MarketSnapshot; replay?: boolean } = {}) {
  const repo = memoryRepo();
  const calls: { mint: string; size: number }[] = [];
  const clock = { now: NOW };
  const snapshot = over.snapshot ?? recorded(BONK).snapshot;
  const app = createApp({
    repo: () => repo,
    now: () => clock.now,
    fetchSnapshot: async (mint, size, deps: DataDeps) => {
      calls.push({ mint, size });
      if (over.replay) return fetchReplay(mint, size, { ...deps, mode: "replay", fixtureDir });
      return snapshot;
    },
  });
  const get = (path: string, ip = "1.1.1.1") =>
    app.request(path, { headers: { "cf-connecting-ip": ip } }, testEnv);
  return { app, repo, calls, get, clock };
}

describe("GET /health", () => {
  it("answers ok with open CORS", async () => {
    const { get } = setup();
    const res = await get("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("returns 500 JSON { error: internal } with CORS headers and no leaked message on uncaught errors", async () => {
    const repo = memoryRepo();
    repo.getCachedResponse = async () => {
      throw new Error("secret d1 failure details");
    };
    repo.listBenchmarkRows = async () => {
      throw new Error("secret d1 failure details");
    };
    const app = createApp({ repo: () => repo, now: () => NOW });
    const res = await app.request("/benchmark", {}, testEnv);
    expect(res.status).toBe(500);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const text = await res.text();
    expect(text).not.toContain("secret");
    expect(JSON.parse(text)).toEqual({ error: "internal" });
  });
});

describe("GET /check validation", () => {
  it("rejects a missing or malformed mint", async () => {
    const { get, calls } = setup();
    expect((await get("/check")).status).toBe(400);
    expect((await get("/check?mint=not-a-mint")).status).toBe(400);
    expect((await get(`/check?mint=${"0".repeat(40)}`)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects sizes outside 10..100000 or non-numeric", async () => {
    const { get, calls } = setup();
    for (const size of ["9.4", "100001", "abc", "NaN", "-5"]) {
      const res = await get(`/check?mint=${BONK}&size=${size}`);
      expect(res.status, size).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("defaults size to 500 and accepts the bounds", async () => {
    const { get, calls } = setup();
    expect((await get(`/check?mint=${BONK}`)).status).toBe(200);
    expect((await get(`/check?mint=${BONK}&size=10`)).status).toBe(200);
    expect((await get(`/check?mint=${BONK}&size=100000`)).status).toBe(200);
    expect(calls.map((c) => c.size)).toEqual([500, 10, 100000]);
  });

  it("rounds sizes to whole dollars so equivalent spellings share one cache entry", async () => {
    const { get, calls } = setup();
    expect((await get(`/check?mint=${BONK}&size=100.0000001`)).status).toBe(200);
    const again = await get(`/check?mint=${BONK}&size=1e2`);
    expect(again.headers.get("x-checkify-cache")).toBe("hit");
    expect(calls.map((c) => c.size)).toEqual([100]);
  });
});

describe("GET /check", () => {
  it("returns 404 when no pools exist", async () => {
    const { get, repo } = setup({ snapshot: { ...recorded(BONK).snapshot, pools: [] } });
    const res = await get(`/check?mint=${BONK}`);
    expect(res.status).toBe(404);
    expect(repo.checks).toHaveLength(0);
  });

  it("rejects USDC, USDT and wrapped SOL on GET /check and GET /quote with 422 before upstream calls or DB writes", async () => {
    const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
    const WSOL = "So11111111111111111111111111111111111111112";
    const repo = memoryRepo();
    let snapshotCalls = 0;
    let tripCalls = 0;
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetchSnapshot: async () => {
        snapshotCalls++;
        return recorded(BONK).snapshot;
      },
      fetchRoundTrips: async () => {
        tripCalls++;
        return { roundTrips: recorded(BONK).snapshot.roundTrips, ammKeys: [] };
      },
    });
    const get = (path: string) => app.request(path, { headers: { "cf-connecting-ip": "1.1.1.1" } }, testEnv);

    const stableMessage = (symbol: string) =>
      `${symbol} is what Checkify prices exits in, so there is no exit to test. Check the token you want to buy instead.`;
    const solMessage =
      "SOL is the base asset most Solana pools trade against, so there is no token exit to test and nothing to buy here. Check the token you want to buy instead.";
    for (const [mint, symbol, message] of [[USDC, "USDC", stableMessage("USDC")], [USDT, "USDT", stableMessage("USDT")], [WSOL, "SOL", solMessage]] as const) {
      const expected = { error: "base_asset", message };
      const checkRes = await get(`/check?mint=${mint}&size=500`);
      expect(checkRes.status, `/check ${symbol}`).toBe(422);
      expect(await checkRes.json()).toEqual(expected);
      const quoteRes = await get(`/quote?mint=${mint}&size=500`);
      expect(quoteRes.status, `/quote ${symbol}`).toBe(422);
      expect(await quoteRes.json()).toEqual(expected);
    }
    expect(snapshotCalls).toBe(0);
    expect(tripCalls).toBe(0);
    expect(repo.checks).toHaveLength(0);
    expect(repo.cache.size).toBe(0);
    expect(repo.hits.size).toBe(0);
  });

  it("returns 502 when the data layer throws", async () => {
    const repo = memoryRepo();
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetchSnapshot: async () => {
        throw new Error("boom");
      },
    });
    const res = await app.request(`/check?mint=${BONK}`, {}, testEnv);
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("boom");
  });

  it("matches the CheckResponse contract from recorded fixtures", async () => {
    const { get, repo } = setup({ replay: true });
    const res = await get(`/check?mint=${BONK}&size=500`);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = await res.json<any>();
    expect(Object.keys(body).sort()).toEqual(
      ["asOf", "attribution", "confidence", "engineVersion", "insider", "mint", "policyVersion", "roundTrips", "sample",
        "signals", "sizeUsd", "token", "trades", "verdict"].sort(),
    );
    expect(body.mint).toBe(BONK);
    expect(body.sizeUsd).toBe(500);
    expect(["holds", "caution", "fails", "insufficient"]).toContain(body.verdict);
    expect(body.token).toEqual({ symbol: expect.any(String), name: expect.any(String) });
    expect(body.attribution).toEqual({ text: "Powered by CoinGecko", url: "https://www.coingecko.com/en/api" });
    expect(body.trades.length).toBeGreaterThan(0);
    expect(body.trades.length).toBeLessThanOrEqual(300);
    expect(Object.keys(body.trades[0]).sort()).toEqual(["kind", "volumeUsd", "wallet"]);
    expect(body.signals.length).toBeGreaterThan(0);

    expect(repo.checks).toHaveLength(1);
    const row = repo.checks[0]!;
    expect(row.snapshotHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.verdict).toBe(body.verdict);
    expect(row.topPoolAddress).toBe(recorded(BONK).snapshot.pools[0]!.address);
    expect(row.priceUsd).toBe(recorded(BONK).snapshot.pools[0]!.priceUsd);
    const stored = JSON.parse(row.resultJson);
    expect(stored.trades).toBeUndefined();
    expect(stored.verdict).toBe(body.verdict);
  });

  it("serves a repeat within 60s from cache and refetches after expiry", async () => {
    const repo = memoryRepo();
    let now = NOW;
    let calls = 0;
    const app = createApp({
      repo: () => repo,
      now: () => now,
      fetchSnapshot: async () => {
        calls++;
        return recorded(BONK).snapshot;
      },
    });
    const hit = (path: string) => app.request(path, {}, testEnv);
    const first = await hit(`/check?mint=${BONK}&size=500`);
    expect(first.headers.get("x-checkify-cache")).toBe("miss");
    now += 59_000;
    const second = await hit(`/check?mint=${BONK}&size=500`);
    expect(second.headers.get("x-checkify-cache")).toBe("hit");
    expect(await second.json()).toEqual(await first.json());
    await hit(`/check?mint=${BONK}&size=600`);
    expect(calls).toBe(2);
    now += 2_000;
    const third = await hit(`/check?mint=${BONK}&size=500`);
    expect(third.headers.get("x-checkify-cache")).toBe("miss");
    expect(calls).toBe(3);
    expect(repo.checks).toHaveLength(3);
  });
});

describe("rate limit", () => {
  it("returns 429 after the per-minute limit per IP, cached hits are free", async () => {
    const { get, calls } = setup();
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) {
      expect((await get(`/check?mint=${BONK}&size=${100 + i}`)).status).toBe(200);
    }
    const blocked = await get(`/check?mint=${BONK}&size=999`);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(calls).toHaveLength(RATE_LIMIT_PER_MINUTE);

    expect((await get(`/check?mint=${BONK}&size=100`)).status).toBe(200);
    expect((await get(`/check?mint=${BONK}&size=999`, "2.2.2.2")).status).toBe(200);
  });

  it("counts every address in one IPv6 /64 together", async () => {
    const { get } = setup();
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) {
      expect((await get(`/check?mint=${BONK}&size=${100 + i}`, `2001:db8:1:2::${i + 1}`)).status).toBe(200);
    }
    expect((await get(`/check?mint=${BONK}&size=999`, "2001:db8:1:2:ffff::9")).status).toBe(429);
    expect((await get(`/check?mint=${BONK}&size=999`, "2001:db8:1:3::1")).status).toBe(200);
  });

  it("caps uncached checks across all IPs per minute", async () => {
    const { get } = setup();
    for (let i = 0; i < GLOBAL_LIMIT_PER_MINUTE; i++) {
      expect((await get(`/check?mint=${BONK}&size=${100 + i}`, `10.0.0.${i}`)).status).toBe(200);
    }
    expect((await get(`/check?mint=${BONK}&size=999`, "10.0.1.1")).status).toBe(429);
  });

  it("caps uncached checks per client per day across minutes", async () => {
    const { get, clock } = setup();
    for (let i = 0; i < CLIENT_LIMIT_PER_DAY; i++) {
      if (i % RATE_LIMIT_PER_MINUTE === 0) clock.now += 60_000;
      expect((await get(`/check?mint=${BONK}&size=${100 + i}`)).status).toBe(200);
    }
    clock.now += 60_000;
    const blocked = await get(`/check?mint=${BONK}&size=999`);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(60);
  });
});

describe("rateLimitKey", () => {
  it("keeps IPv4 and reduces IPv6 to its /64", () => {
    expect(rateLimitKey("1.2.3.4")).toBe("1.2.3.4");
    expect(rateLimitKey("2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
  });
});
