import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fetchSnapshot as fetchReplay, fsStore } from "../src/node/fixtures.ts";
import {
  fetchRoundTrips, fetchSnapshot, isBackedXStock, OWNER_LOOKUP_MAX, parseInsider, resetRwaCache, XSTOCKS_FREEZE_AUTHORITY, XSTOCKS_MINT_AUTHORITY,
} from "../src/snapshot.ts";
import { fixtureFetch, ReplayMissError } from "../src/http.ts";
import { decodeEntities } from "../src/entities.ts";
import type { DataDeps, Holder } from "@checkify/core";

const root = resolve(import.meta.dirname, "../../..");
const fixtureDir = join(root, "fixtures");
const localFixtureDir = join(import.meta.dirname, "fixtures");
const mints = readdirSync(join(fixtureDir, "snapshots")).map((f) => f.replace(/\.json$/, ""));
const RPC = "https://rpc.invalid";
const base = (over: Partial<DataDeps> = {}): DataDeps => ({
  cgKey: "test-key", rpcUrl: RPC, mode: "replay", fixtureDir, ...over,
});
const recorded = (mint: string) => JSON.parse(readFileSync(join(fixtureDir, "snapshots", `${mint}.json`), "utf8"));

describe("replay normalization", () => {
  it("has 5 recorded mints", () => {
    expect(mints.length).toBeGreaterThanOrEqual(5);
  });

  for (const mint of mints) {
    it(`reproduces the recorded snapshot for ${mint}`, async () => {
      const { sizeUsd, snapshot } = recorded(mint);
      resetRwaCache();
      const s = await fetchReplay(mint, sizeUsd, base());
      const expectedHolders = snapshot.topHolders?.map((h: Holder, i: number) =>
        i >= OWNER_LOOKUP_MAX && h.isPool === false ? { ...h, isPool: null } : h,
      );
      const { saturatedTradePools, ...rest } = s;
      const perPool = new Map<string, number>();
      for (const t of s.trades ?? []) perPool.set(t.pool, (perPool.get(t.pool) ?? 0) + 1);
      expect([...(saturatedTradePools ?? [])].sort()).toEqual([...perPool].filter(([, n]) => n === 300).map(([p]) => p).sort());
      expect({ ...rest, fetchedAt: "", roundTrips: s.roundTrips?.map((r) => ({ ...r, quotedAt: "" })) }).toEqual({
        ...snapshot,
        fetchedAt: "",
        topHolders: expectedHolders,
        roundTrips: snapshot.roundTrips?.map((r: object) => ({ ...r, quotedAt: "" })),
      });
      expect(s.token?.mint).toBe(mint);
      expect(s.pools.length).toBeGreaterThan(0);
      for (let i = 1; i < s.pools.length; i++) expect(s.pools[i - 1]!.reserveUsd).toBeGreaterThanOrEqual(s.pools[i]!.reserveUsd);
      expect(s.trades?.length).toBeGreaterThan(0);
      expect(new Set(s.trades!.map((t) => t.pool)).size).toBeLessThanOrEqual(3);
      expect(s.topHolders!.length).toBeLessThanOrEqual(40);
      expect(s.token?.mintAuthority).not.toBe("unknown");
      expect(s.roundTrips?.map((r) => r.multiplier)).toEqual([0.5, 1, 3]);
      for (const r of s.roundTrips ?? []) {
        expect(r.outUsd).not.toBeNull();
        expect(r.lossPct).toBeCloseTo(((r.inUsd - r.outUsd!) / r.inUsd) * 100, 9);
        expect(r.buyRoute.length).toBeGreaterThan(0);
      }
    });
  }

  it("fails loudly on a replay miss", async () => {
    await expect(fetchReplay(mints[0]!, 12345, base())).rejects.toBeInstanceOf(ReplayMissError);
  });

  it("flags looked-up holders on Bonk and marks unlooked-up holders past OWNER_LOOKUP_MAX as isPool null", async () => {
    const mint = mints.find((m) => m.startsWith("DezXAZ"))!;
    const s = await fetchReplay(mint, recorded(mint).sizeUsd, base());
    expect(s.topHolders!.length).toBe(40);
    expect(s.topHolders!.slice(0, OWNER_LOOKUP_MAX).every((h) => typeof h.isPool === "boolean")).toBe(true);
    expect(s.topHolders!.slice(OWNER_LOOKUP_MAX).every((h) => h.isPool === null)).toBe(true);
  });
});

describe("bonding curve sell probe", () => {
  it("marks depth-limited sells as exceeds_depth when a 10% probe routes", async () => {
    const mint = "2SDrAmsK13h3YuQuZoqTgDKwfCaMTCXTp3HM9eiEpump";
    const f = fixtureFetch("replay", mint, fsStore(localFixtureDir), RPC, fetch);
    const { roundTrips } = await fetchRoundTrips(mint, 10, { ...base({ mode: "live" }), fetch: f });
    expect(roundTrips).toHaveLength(3);
    const [half, one, three] = roundTrips!;
    expect(half).toMatchObject({
      multiplier: 0.5,
      inUsd: 5,
      outUsd: 4.85,
      buyRoute: ["Pump.fun"],
      sellRoute: ["Pump.fun"],
    });
    expect(half!.lossPct).toBeCloseTo(3, 9);
    expect(half!.sellLimit).toBeUndefined();
    expect(one).toMatchObject({
      multiplier: 1,
      inUsd: 10,
      outUsd: null,
      lossPct: null,
      sellLimit: "exceeds_depth",
      buyRoute: ["Pump.fun"],
      sellRoute: [],
    });
    expect(three).toMatchObject({
      multiplier: 3,
      inUsd: 30,
      outUsd: null,
      lossPct: null,
      sellLimit: "exceeds_depth",
      buyRoute: ["Pump.fun"],
      sellRoute: [],
    });
  });

  it("keeps 100% loss when both full sell and 10% probe have no route", async () => {
    const mint = "NoExit1111111111111111111111111111111111111";
    const f = fixtureFetch("replay", mint, fsStore(localFixtureDir), RPC, fetch);
    const { roundTrips } = await fetchRoundTrips(mint, 10, { ...base({ mode: "live" }), fetch: f });
    expect(roundTrips).toHaveLength(3);
    for (const r of roundTrips!) {
      expect(r.outUsd).toBe(0);
      expect(r.lossPct).toBe(100);
      expect(r.sellRoute).toEqual([]);
      expect(r.sellLimit).toBeUndefined();
    }
  });
});

describe("rwa fields", () => {
  const sizeOf = (m: string) => recorded(m).sizeUsd as number;
  const spcx = mints.find((m) => m.startsWith("Xs3oZw"))!;
  const bonk = mints.find((m) => m.startsWith("DezXAZ"))!;

  it("fills coingeckoId and rwaAssetType for an xStock", async () => {
    resetRwaCache();
    const s = await fetchReplay(spcx, sizeOf(spcx), base());
    expect(s.token?.coingeckoId).toBe("spacex-xstocks");
    expect(s.token?.rwaAssetType).toBe("stock");
  });

  it("is null, never undefined, when unlisted", async () => {
    resetRwaCache();
    const s = await fetchReplay(bonk, sizeOf(bonk), base());
    expect(s.token?.coingeckoId).toBe("bonk");
    expect(s.token?.rwaAssetType).toBeNull();
  });

  it("fetches /rwas/list once and serves later checks from the 24h cache", async () => {
    resetRwaCache();
    let listCalls = 0;
    const replay = fixtureFetch("replay", spcx, fsStore(fixtureDir), RPC, fetch);
    const counting: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/rwas/list")) listCalls++;
      return replay(input, init);
    };
    const deps: DataDeps = { ...base({ mode: "live" }), fetch: counting };
    await fetchSnapshot(spcx, sizeOf(spcx), deps);
    const second = await fetchSnapshot(spcx, sizeOf(spcx), deps);
    expect(listCalls).toBe(1);
    expect(second.token?.rwaAssetType).toBe("stock");
  });

  it("does not call /rwas/list without a coingeckoId", async () => {
    resetRwaCache();
    let listCalls = 0;
    const deps: DataDeps = {
      ...base({ mode: "live" }),
      fetch: async (input) => {
        if ((typeof input === "string" ? input : (input as Request).url).includes("/rwas/list")) listCalls++;
        return new Response("{}", { status: 500 });
      },
    };
    const s = await fetchSnapshot(spcx, 1, deps);
    expect(listCalls).toBe(0);
    expect(s.token).toBeNull();
  });

  it("a failed list call is retried next time and Backed xStocks are still detected by issuer authority", async () => {
    resetRwaCache();
    const replay = fixtureFetch("replay", spcx, fsStore(fixtureDir), RPC, fetch);
    let fail = true;
    let listCalls = 0;
    const f: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/rwas/list")) listCalls++;
      if (fail && url.includes("/rwas/list")) return new Response("{}", { status: 429 });
      return replay(input, init);
    };
    const deps: DataDeps = { ...base({ mode: "live" }), fetch: f };
    const first = await fetchSnapshot(spcx, sizeOf(spcx), deps);
    expect(first.token?.mintAuthority).toBe(XSTOCKS_MINT_AUTHORITY);
    expect(first.token?.freezeAuthority).toBe(XSTOCKS_FREEZE_AUTHORITY);
    expect(first.token?.rwaAssetType).toBe("stock");
    fail = false;
    expect((await fetchSnapshot(spcx, sizeOf(spcx), deps)).token?.rwaAssetType).toBe("stock");
    expect(listCalls).toBe(2);
  });

  it("matches the Backed issuer only when both authorities match", () => {
    expect(isBackedXStock({ mintAuthority: XSTOCKS_MINT_AUTHORITY, freezeAuthority: XSTOCKS_FREEZE_AUTHORITY })).toBe(true);
    expect(isBackedXStock({ mintAuthority: null, freezeAuthority: XSTOCKS_FREEZE_AUTHORITY })).toBe(false);
    expect(isBackedXStock({ mintAuthority: XSTOCKS_MINT_AUTHORITY, freezeAuthority: "Freeze111111111111111111111111111" })).toBe(false);
    expect(isBackedXStock(null)).toBe(false);
  });
});

describe("insider fields from token info", () => {
  const sizeOf = (m: string) => recorded(m).sizeUsd as number;
  const job = mints.find((m) => m.startsWith("9Pq7aL"))!;
  const jelly = mints.find((m) => m.startsWith("As3rxG"))!;
  const bonk = mints.find((m) => m.startsWith("DezXAZ"))!;

  it("parses developer holding, distribution, honeypot and GT Score details", async () => {
    const s = await fetchReplay(job, sizeOf(job), base());
    expect(s.token?.developerAddress).toBe("BjRpXg6AFH2MKF6GH8iT7aTSC21UNuaJhEtCc96FeHuo");
    expect(s.token?.developerHoldingPct).toBe(1.04);
    expect(s.token?.holderDistribution).toEqual([
      { bucket: "top_10", pct: 8.9931 },
      { bucket: "11_20", pct: 4.8706 },
      { bucket: "21_40", pct: 8.3607 },
      { bucket: "rest", pct: 77.7756 },
    ]);
    expect(s.token?.isHoneypot).toBe("unknown");
    expect(s.token?.gtScoreDetails).toEqual({ pool: 77.143, transaction: 100, creation: 100, info: 100, holders: 85 });
    expect(s.token?.launchpad).toEqual({ graduationPct: null, completed: false, completedAt: null, migratedPoolAddress: null });
  });

  it("parses a graduated launchpad token", async () => {
    const s = await fetchReplay(jelly, sizeOf(jelly), base());
    expect(s.token?.launchpad?.completed).toBe(true);
    expect(s.token?.launchpad?.graduationPct).toBe(100);
    expect(s.token?.launchpad?.migratedPoolAddress).toBe("uGJxymSRLaYrFMk2PKM4x9Q2oCFmYt3cKaQDvtcjwBU");
    expect(s.token?.launchpad?.completedAt).toMatch(/^2026-12-02T07:46:35/);
  });

  it("leaves launchpad null when the response has no launchpad_details", async () => {
    const s = await fetchReplay(bonk, sizeOf(bonk), base());
    expect(s.token?.launchpad).toBeNull();
    expect(s.token?.developerHoldingPct).toBe(0);
  });

  it("maps every documented is_honeypot value and ignores the rest", () => {
    expect(parseInsider({ is_honeypot: true }).isHoneypot).toBe(true);
    expect(parseInsider({ is_honeypot: false }).isHoneypot).toBe(false);
    expect(parseInsider({ is_honeypot: "unknown" }).isHoneypot).toBe("unknown");
    expect(parseInsider({ is_honeypot: "yes" }).isHoneypot).toBe(true);
    expect(parseInsider({ is_honeypot: "maybe" }).isHoneypot).toBeNull();
    expect(parseInsider(undefined)).toEqual({
      developerAddress: null, developerHoldingPct: null, holderDistribution: null, launchpad: null, isHoneypot: null, gtScoreDetails: null,
    });
  });

  it("keeps the bucket keys other chains use", () => {
    const d = parseInsider({ holders: { distribution_percentage: { top_10: "50", "11_30": "10", "31_50": "5", rest: "35" } } });
    expect(d.holderDistribution?.map((b) => b.bucket)).toEqual(["top_10", "11_30", "31_50", "rest"]);
  });

  it("makes no extra API calls", async () => {
    const urls: string[] = [];
    const replay = fixtureFetch("replay", job, fsStore(fixtureDir), RPC, fetch);
    const f: typeof fetch = async (input, init) => {
      urls.push(typeof input === "string" ? input : (input as Request).url);
      return replay(input, init);
    };
    resetRwaCache();
    await fetchSnapshot(job, sizeOf(job), { ...base({ mode: "live" }), fetch: f });
    expect(urls.filter((u) => u.includes("/info"))).toHaveLength(1);
    expect(urls.filter((u) => u.includes("coingecko.com"))).toHaveLength(new Set(urls.filter((u) => u.includes("coingecko.com"))).size);
  });
});

describe("missing sources", () => {
  const mint = mints.find((m) => m.startsWith("JUPyiw"))!;
  const sizeUsd = () => recorded(mint).sizeUsd as number;

  const withFailures = (fail: (url: string, body: string) => number | null): DataDeps => {
    const replay = fixtureFetch("replay", mint, fsStore(fixtureDir), RPC, fetch);
    const f: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      const status = fail(url, typeof init?.body === "string" ? init.body : "");
      if (status !== null) return new Response("{}", { status });
      return replay(input, init);
    };
    return { ...base({ mode: "live" }), fetch: f };
  };

  for (const status of [500, 429]) {
    it(`everything returns ${status}: no throw, nothing fabricated`, async () => {
      const s = await fetchSnapshot(mint, sizeUsd(), withFailures(() => status));
      expect(s.token).toBeNull();
      expect(s.pools).toEqual([]);
      expect(s.trades).toBeNull();
      expect(s.topTraders).toBeNull();
      expect(s.topHolders).toBeNull();
      expect(s.roundTrips).toBeNull();
    });

    it(`CoinGecko ${status}: Jupiter and RPC data survive`, async () => {
      const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u) => (u.includes("coingecko.com") ? status : null)));
      expect(s.pools).toEqual([]);
      expect(s.trades).toBeNull();
      expect(s.topHolders).toBeNull();
      expect(s.roundTrips).toHaveLength(3);
      expect(s.token?.mintAuthority).not.toBe("unknown");
      expect(s.token?.gtScore).toBeNull();
      expect(s.token?.createdAt).toBeNull();
    });

    it(`Jupiter ${status}: roundTrips null, rest intact`, async () => {
      const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u) => (u.includes("jup.ag") ? status : null)));
      expect(s.roundTrips).toBeNull();
      expect(s.trades?.length).toBeGreaterThan(0);
      expect(s.token?.symbol).toBe("JUP");
    });

    it(`RPC ${status}: authorities become unknown instead of trusting CoinGecko`, async () => {
      const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u) => (u === RPC ? status : null)));
      expect(s.token?.symbol).toBe("JUP");
      expect(s.token?.isToken2022).toBe(false);
      expect(s.token?.extensions).toEqual([]);
      expect(s.token?.mintAuthority).toBe("unknown");
      expect(s.token?.freezeAuthority).toBe("unknown");
    });

    it(`RPC ${status} on holder owners: unidentified holders are unclassified`, async () => {
      const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u, body) => (u === RPC && body.includes("getMultipleAccounts") ? status : null)));
      expect(s.token?.mintAuthority).not.toBe("unknown");
      expect(s.topHolders!.some((h) => h.isPool === null)).toBe(true);
      expect(s.topHolders!.every((h) => h.isPool !== false)).toBe(true);
    });

    it(`Jupiter ${status} on the sell leg only: no trip is recorded`, async () => {
      const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u) => (u.includes("jup.ag") && u.includes(`inputMint=${mint}`) ? status : null)));
      expect(s.roundTrips).toBeNull();
    });
  }

  it("a rejected sell after a successful buy records a 100% loss trip", async () => {
    const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u) => (u.includes("jup.ag") && u.includes(`inputMint=${mint}`) ? 400 : null)));
    expect(s.roundTrips?.map((r) => r.multiplier)).toEqual([0.5, 1, 3]);
    for (const r of s.roundTrips!) {
      expect(r.outUsd).toBe(0);
      expect(r.lossPct).toBe(100);
      expect(r.sellRoute).toEqual([]);
    }
  });

  it("counts lock and vote-escrow program accounts as holders, not pools", async () => {
    const s = await fetchReplay(mint, sizeUsd(), base());
    expect(s.topHolders!.find((h) => h.address === "6wsjaQTidXNqmPDw4st2yMtFmTk7yyBEox5SydFQeJe7")?.isPool).toBe(false);
  });

  it("a single failing pool trades call keeps the other pools", async () => {
    const s = await fetchSnapshot(mint, sizeUsd(), withFailures((u) => (/pools\/[^/]+\/trades/.test(u) && u.includes(recorded(mint).snapshot.pools[0].address) ? 500 : null)));
    expect(s.trades?.length).toBeGreaterThan(0);
    expect(s.trades!.every((t) => t.pool !== recorded(mint).snapshot.pools[0].address)).toBe(true);
  });

  it("retries transient RPC failures and uses fallback RPC when configured", async () => {
    const replay = fixtureFetch("replay", mint, fsStore(fixtureDir), RPC, fetch);
    let rpcHits = 0;
    const retryFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === RPC && ++rpcHits <= 2) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "rate limited" } }), { status: 200 });
      return replay(input, init);
    };
    const retried = await fetchSnapshot(mint, sizeUsd(), { ...base({ mode: "live" }), fetch: retryFetch });
    expect(retried.token?.mintAuthority).not.toBe("unknown");

    const fallback = "https://rpc-fallback.invalid";
    let usedFallback = false;
    const fbFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === RPC) return new Response("{}", { status: 429 });
      if (url === fallback) {
        usedFallback = true;
        return replay(RPC, init);
      }
      return replay(input, init);
    };
    const recovered = await fetchSnapshot(mint, sizeUsd(), { ...base({ mode: "live", rpcFallbackUrl: fallback }), fetch: fbFetch });
    expect(usedFallback).toBe(true);
    expect(recovered.token?.mintAuthority).not.toBe("unknown");
  });

  it("does not retry an RPC that answers 429, since a throttled provider stays throttled", async () => {
    const replay = fixtureFetch("replay", mint, fsStore(fixtureDir), RPC, fetch);
    let rpcCalls = 0;
    const f: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === RPC) {
        rpcCalls++;
        return new Response("{}", { status: 429 });
      }
      return replay(input, init);
    };
    resetRwaCache();
    const s = await fetchSnapshot(mint, sizeUsd(), { ...base({ mode: "live" }), fetch: f });
    expect(s.token?.mintAuthority).toBe("unknown");
    expect(rpcCalls).toBe(2);
  });

  it("puts a timeout on every CoinGecko, Jupiter and RPC request", async () => {
    const replay = fixtureFetch("replay", mint, fsStore(fixtureDir), RPC, fetch);
    const signals: unknown[] = [];
    const f: typeof fetch = async (input, init) => {
      signals.push(init?.signal);
      return replay(input, init);
    };
    resetRwaCache();
    await fetchSnapshot(mint, sizeUsd(), { ...base({ mode: "live" }), fetch: f });
    expect(signals.length).toBeGreaterThan(5);
    expect(signals.every((sg) => sg instanceof AbortSignal)).toBe(true);
  });

  it("drops trades with missing or non-string block_timestamp instead of throwing", async () => {
    const replay = fixtureFetch("replay", mint, fsStore(fixtureDir), RPC, fetch);
    const f: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (/pools\/[^/]+\/trades/.test(url)) {
        return new Response(JSON.stringify({
          data: [
            { attributes: { tx_from_address: "w1", kind: "buy", volume_in_usd: "100", block_timestamp: "2026-12-03T10:00:00Z" } },
            { attributes: { tx_from_address: "w2", kind: "sell", volume_in_usd: "50", block_timestamp: null } },
            { attributes: { tx_from_address: "w3", kind: "buy", volume_in_usd: "75" } },
            { attributes: { tx_from_address: "w4", kind: "sell", volume_in_usd: "60", block_timestamp: 1700000000 } },
            { attributes: { tx_from_address: "w5", kind: "buy", volume_in_usd: "80", block_timestamp: "" } },
            { attributes: { tx_from_address: "w6", kind: "sell", volume_in_usd: "200", block_timestamp: "2026-12-03T11:00:00Z" } },
          ],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return replay(input, init);
    };
    const s = await fetchSnapshot(mint, sizeUsd(), { ...base({ mode: "live" }), fetch: f });
    expect(s.trades).not.toBeNull();
    const wallets = new Set(s.trades!.map((t) => t.wallet));
    expect([...wallets].sort()).toEqual(["w1", "w6"]);
    expect(s.trades![0]!.blockTime).toBe("2026-12-03T11:00:00Z");
    expect(s.trades![s.trades!.length - 1]!.blockTime).toBe("2026-12-03T10:00:00Z");
  });

  it("network exceptions are swallowed", async () => {
    const deps: DataDeps = { ...base({ mode: "live" }), fetch: async () => { throw new TypeError("network down"); } };
    const s = await fetchSnapshot(mint, sizeUsd(), deps);
    expect(s.token).toBeNull();
    expect(s.roundTrips).toBeNull();
  });

  it("rejects record/replay mode without the fixture wrapper", async () => {
    await expect(fetchSnapshot(mint, 1, base())).rejects.toThrow(/data\/node/);
  });
});

describe("fixtures hygiene", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      statSync(p).isDirectory() ? walk(p) : files.push(p);
    }
  };
  walk(fixtureDir);

  it("never contains the API key, key headers or RPC URL", () => {
    const envPath = join(root, ".env");
    const secrets: string[] = [];
    if (existsSync(envPath)) {
      for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
        const m = /^(COINGECKO_API_KEY|JUPITER_API_KEY|SOLANA_RPC_URL)\s*=\s*(.+)$/.exec(line);
        if (m && m[2]!.trim().length > 8) secrets.push(m[2]!.trim());
      }
    }
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const s of secrets) expect(text.includes(s), f).toBe(false);
      expect(/x-cg-pro-api-key|x-api-key|CG-[A-Za-z0-9]{20,}/i.test(text), f).toBe(false);
    }
  });
});

describe("html entities in CoinGecko names", () => {
  it("decodes named and numeric entities once", () => {
    expect(decodeEntities("Trump Media &amp; Technology Group Corp.")).toBe("Trump Media & Technology Group Corp.");
    expect(decodeEntities("&lt;b&gt; &quot;Q&quot; &#39;A&#39; &#x263A; &AMP;")).toBe("<b> \"Q\" 'A' \u263a &");
    expect(decodeEntities("&amp;amp; &bogus; & plain")).toBe("&amp; &bogus; & plain");
  });

  it("decodes the token name and symbol in a snapshot", async () => {
    const bonk = mints.find((m) => m.startsWith("DezXAZ"))!;
    const replay = fixtureFetch("replay", bonk, fsStore(fixtureDir), RPC, fetch);
    const f: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      const res = await replay(input, init);
      if (!url.includes(`/tokens/${bonk}/info`)) return res;
      const json = await res.json() as { data: { attributes: { name: string; symbol: string } } };
      json.data.attributes.name = "Bonk &amp; Friends";
      json.data.attributes.symbol = "B&amp;F";
      return new Response(JSON.stringify(json), { status: 200 });
    };
    const s = await fetchSnapshot(bonk, recorded(bonk).sizeUsd, { ...base({ mode: "live" }), fetch: f });
    expect(s.token?.name).toBe("Bonk & Friends");
    expect(s.token?.symbol).toBe("B&F");
  });
});
