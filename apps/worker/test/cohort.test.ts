import { describe, expect, it } from "vitest";
import type { MarketSnapshot } from "@checkify/core";
import { createApp } from "../src/app.ts";
import { GLOBAL_LIMIT_PER_DAY } from "../src/check.ts";
import {
  CANDIDATE_CALLS, CHECK_CALLS, CHECK_CALLS_WORST, COHORT_CRON, COHORT_SLOT_MS, LIQUID_MIN_AGE_HOURS,
  LIQUID_MIN_RESERVE_USD, LIQUID_PAGES, RUN_OVERHEAD_CALLS, SUBREQUEST_BUDGET, SUBREQUEST_LIMIT, batchSize, runCohort, secondaryFeed,
  selectCandidates,
} from "../src/cohort.ts";
import { runScheduled } from "../src/scheduled.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mint = (i: number) => `Mint${String(i).padStart(2, "0")}${"1".repeat(34)}`;

function pool(base: string, name: string, over: Record<string, unknown> = {}, quote = WSOL) {
  return {
    attributes: {
      address: `pool-${base}`, name, reserve_in_usd: "50000", pool_created_at: "2026-12-09T00:00:00Z",
      base_token_price_usd: "0.5", quote_token_price_usd: "150", volume_usd: { h24: "1000" }, ...over,
    },
    relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } },
  };
}

function listFetch(trending: unknown[], fresh: unknown[], urls: string[] = []): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    urls.push(url);
    if (url.includes("/trending_pools")) return new Response(JSON.stringify({ data: trending }));
    if (url.includes("/new_pools")) return new Response(JSON.stringify({ data: fresh }));
    return new Response("{}", { status: 404 });
  };
}

const snapshot = recorded(BONK).snapshot;
const makeCtx = (repo = memoryRepo(), f: typeof fetch = listFetch([], []), calls: string[] = []) => ({
  env: testEnv,
  repo,
  fetch: f,
  now: () => NOW,
  fetchSnapshot: async (m: string) => {
    calls.push(m);
    return { ...snapshot, mint: m } as MarketSnapshot;
  },
});

describe("selectCandidates", () => {
  const cand = (m: string, reserve = 50_000) => ({ mint: m, pool: "p", symbol: "S", reserveUsd: reserve, ageHours: 10, volume24h: 0, source: "x" });

  it("interleaves lists, de-duplicates, skips taken mints and thin pools", () => {
    const out = selectCandidates(
      [[cand("a"), cand("b"), cand("c")], [cand("a"), cand("d"), cand("thin", 100), cand("e")]],
      new Set(["b"]),
      4,
    );
    expect(out.map((c) => c.mint)).toEqual(["a", "d", "c", "e"]);
  });
});

describe("runCohort", () => {
  it("drops stablecoins, SOL and wSOL pairs, and mints already in the cohort", async () => {
    const repo = memoryRepo();
    await repo.insertCheck({
      mint: mint(1), sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p",
      snapshotHash: "h", resultJson: "{}", priceUsd: 1, topPoolAddress: "p", topPoolReserveUsd: 1,
      createdAt: "2026-12-10T06:00:00.000Z", source: "cohort",
    });
    const trending = [
      pool(mint(1), "AAA / SOL"),
      pool(WSOL, `${"BBB"} / SOL`),
      pool(USDC, "USDC / SOL"),
      pool(mint(2), "USDX / SOL"),
      pool(mint(3), "CCC / SOL"),
    ];
    const fresh = [pool(mint(3), "CCC / SOL"), pool(WSOL, "SOL / DDD", {}, mint(4)), pool(mint(5), "EEE / SOL")];
    const calls: string[] = [];
    const run = await runCohort(makeCtx(repo, listFetch(trending, fresh), calls));
    expect(calls.sort()).toEqual([mint(3), mint(4)].sort());
    expect(run.sampled).toBe(2);
    expect(repo.checks.filter((c) => c.source === "cohort")).toHaveLength(3);
    expect(new Set(repo.checks.map((c) => c.mint)).size).toBe(3);
  });

  it("stores cohort rows at 500 USD without per-IP limits or cache writes", async () => {
    const repo = memoryRepo();
    await runCohort(makeCtx(repo, listFetch([pool(mint(1), "AAA / SOL")], [])));
    expect(repo.checks).toHaveLength(1);
    expect(repo.checks[0]).toMatchObject({ source: "cohort", sizeUsd: 500, mint: mint(1) });
    expect(repo.cache.size).toBe(0);
    expect([...repo.hits.keys()].every((k) => k.startsWith("global-day:"))).toBe(true);
  });

  it("stops when the global daily cap is reached", async () => {
    const repo = memoryRepo();
    const day = Math.floor(NOW / 1000 / 60 / 1440);
    repo.hits.set(`global-day:${day}:${(day + 1) * 1440}`, GLOBAL_LIMIT_PER_DAY);
    const run = await runCohort(makeCtx(repo, listFetch([pool(mint(1), "AAA / SOL")], [])));
    expect(run.capReached).toBe(true);
    expect(repo.checks).toHaveLength(0);
  });

  it("skips a run quietly when the candidate lists fail", async () => {
    const repo = memoryRepo();
    const run = await runCohort(makeCtx(repo, async () => new Response("no", { status: 500 })));
    expect(run).toMatchObject({ candidates: 0, sampled: 0 });
    expect(repo.checks).toHaveLength(0);
  });

  it("rotates the second feed across new_pools, pools/megafilter, xStock RWA search, and established pools", async () => {
    expect(secondaryFeed(NOW).source).toBe("new_pools");
    expect(secondaryFeed(NOW + COHORT_SLOT_MS).url).toContain("/onchain/pools/megafilter?");
    expect(secondaryFeed(NOW + 2 * COHORT_SLOT_MS).url).toContain("/onchain/search/pools?query=xStock&network=solana");

    const seen: string[] = [];
    const repo = memoryRepo();
    const ctx = makeCtx(repo, async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      seen.push(url);
      if (url.includes("/search/pools")) return new Response(JSON.stringify({ data: [pool(mint(8), "NVDAx / USDC", {}, USDC)] }));
      return new Response(JSON.stringify({ data: [pool(mint(7), "AAA / SOL")] }));
    });
    const run = await runCohort({ ...ctx, now: () => NOW + 2 * COHORT_SLOT_MS });
    expect(seen.some((u) => u.includes("/search/pools?query=xStock"))).toBe(true);
    expect(run.sampled).toBe(2);
    expect(repo.checks.map((c) => c.mint).sort()).toEqual([mint(7), mint(8)].sort());
  });
});

describe("established feed", () => {
  it("fills the fourth slot from liquid, busy, week-old Solana pools", async () => {
    const slot = NOW + 3 * COHORT_SLOT_MS;
    const feed = secondaryFeed(slot);
    expect(feed.source).toBe("established");
    const q = new URL(feed.url).searchParams;
    expect(feed.url).toContain("/onchain/pools/megafilter?");
    expect(q.get("networks")).toBe("solana");
    expect(q.get("sort")).toBe("h24_tx_count_desc");
    expect(Number(q.get("reserve_in_usd_min"))).toBe(250_000);
    expect(LIQUID_MIN_RESERVE_USD).toBe(250_000);
    expect(Number(q.get("pool_created_hour_min"))).toBe(168);
    expect(LIQUID_MIN_AGE_HOURS).toBe(168);
    expect(secondaryFeed(slot + COHORT_SLOT_MS).source).toBe("new_pools");

    const urls: string[] = [];
    const repo = memoryRepo();
    const old = { pool_created_at: "2026-11-01T00:00:00Z", reserve_in_usd: "400000" };
    const established = [
      pool(mint(20), "YOUNG / SOL", { reserve_in_usd: "400000", pool_created_at: "2026-12-10T06:00:00Z" }),
      pool(mint(21), "OLD1 / SOL", old),
      pool(mint(22), "OLD2 / SOL", old),
    ];
    const ctx = makeCtx(repo, async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      urls.push(url);
      if (url.includes("/pools/megafilter")) return new Response(JSON.stringify({ data: established }));
      return new Response(JSON.stringify({ data: [pool(mint(23), "HOT / SOL")] }));
    });
    const run = await runCohort({ ...ctx, now: () => slot });
    expect(urls).toHaveLength(CANDIDATE_CALLS);
    expect(run.sampled).toBe(batchSize());
    expect(repo.checks.map((c) => c.mint)).toEqual([mint(21), mint(22)].slice(0, batchSize()));
    expect(run.subrequests).toBeLessThanOrEqual(SUBREQUEST_BUDGET);
  });

  it("tops up from trending when the established feed has too few new tokens", async () => {
    const slot = NOW + 3 * COHORT_SLOT_MS;
    const repo = memoryRepo();
    const ctx = makeCtx(repo, async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/pools/megafilter")) {
        return new Response(JSON.stringify({ data: [pool(mint(21), "OLD1 / SOL", { pool_created_at: "2026-11-01T00:00:00Z" })] }));
      }
      return new Response(JSON.stringify({ data: [pool(mint(23), "HOT / SOL")] }));
    });
    await runCohort({ ...ctx, now: () => slot });
    expect(repo.checks.map((c) => c.mint)).toEqual([mint(21), mint(23)]);
  });
});

describe("established lead every run", () => {
  it("samples a mature liquid trending pool first and keeps the new-pool feed as fallback", async () => {
    const repo = memoryRepo();
    const established = pool(mint(60), "MATURE / SOL", {
      reserve_in_usd: "50000",
      pool_created_at: "2026-11-01T00:00:00Z",
    });
    const risky = pool(mint(61), "FRESH / SOL", {
      reserve_in_usd: "5000",
      pool_created_at: "2026-12-10T11:00:00Z",
    });
    const run = await runCohort(makeCtx(repo, listFetch([established], [risky])));
    expect(run.sampled).toBe(2);
    expect(repo.checks.map((c) => c.mint)).toEqual([mint(60), mint(61)]);
  });

  it("puts one established token at the front of each later run from the cached feed without extra upstream calls", async () => {
    const slot = NOW + 3 * COHORT_SLOT_MS;
    const repo = memoryRepo();
    const old = { pool_created_at: "2026-11-01T00:00:00Z", reserve_in_usd: "400000" };
    const established = [mint(30), mint(31), mint(32), mint(33), mint(34)].map((m, i) => pool(m, `OLD${i} / SOL`, old));
    const hot = Array.from({ length: 6 }, (_, i) => pool(mint(40 + i), `HOT${i} / SOL`, { reserve_in_usd: "10000" }));
    const urls: string[] = [];
    const ctx = makeCtx(repo, async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      urls.push(url);
      if (url.includes("/pools/megafilter") && url.includes("pool_created_hour_min")) return new Response(JSON.stringify({ data: established }));
      return new Response(JSON.stringify({ data: hot }));
    });

    await runCohort({ ...ctx, now: () => slot });
    expect(repo.checks.map((c) => c.mint)).toEqual([mint(30), mint(31)]);

    const leads: string[] = [];
    for (let k = 1; k <= 3; k++) {
      urls.length = 0;
      const before = repo.checks.length;
      const run = await runCohort({ ...ctx, now: () => slot + k * COHORT_SLOT_MS });
      expect(urls).toHaveLength(CANDIDATE_CALLS);
      expect(urls.some((u) => u.includes("pool_created_hour_min"))).toBe(false);
      expect(run.subrequests).toBeLessThanOrEqual(SUBREQUEST_BUDGET);
      leads.push(repo.checks[before]!.mint);
    }
    expect(leads).toEqual([mint(32), mint(33), mint(34)]);
  });

  it("pages through the liquid feed one page per two-hour cycle and wraps after the last page", () => {
    const slot = NOW + 3 * COHORT_SLOT_MS;
    const cycle = 4 * COHORT_SLOT_MS;
    const pages = Array.from({ length: LIQUID_PAGES + 1 }, (_, k) => new URL(secondaryFeed(slot + k * cycle).url).searchParams.get("page"));
    expect(LIQUID_PAGES).toBe(6);
    expect(new Set(pages.slice(0, 6)).size).toBe(6);
    expect(pages[6]).toBe(pages[0]);
  });

  it("samples one liquid token and one risky token in each non-liquid run, alternating the risky feed", async () => {
    const slot = NOW + 3 * COHORT_SLOT_MS;
    const repo = memoryRepo();
    const old = { pool_created_at: "2026-11-01T00:00:00Z", reserve_in_usd: "400000" };
    const liquid = [mint(30), mint(31), mint(32), mint(33), mint(34), mint(35), mint(36), mint(37)].map((m, i) => pool(m, `OLD${i} / SOL`, old));
    const thin = { reserve_in_usd: "10000" };
    const trending = Array.from({ length: 4 }, (_, i) => pool(mint(50 + i), `TR${i} / SOL`, thin));
    const fresh = Array.from({ length: 4 }, (_, i) => pool(mint(60 + i), `NEW${i} / SOL`, thin));
    const ctx = makeCtx(repo, async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("h24_tx_count_desc")) return new Response(JSON.stringify({ data: liquid }));
      if (url.includes("/trending_pools")) return new Response(JSON.stringify({ data: trending }));
      if (url.includes("/new_pools")) return new Response(JSON.stringify({ data: fresh }));
      return new Response(JSON.stringify({ data: [] }));
    });
    for (const k of [0, 1, 4, 5]) await runCohort({ ...ctx, now: () => slot + k * COHORT_SLOT_MS });
    const picked = repo.checks.map((c) => c.mint);
    expect(picked.filter((_, i) => i !== 3 && i !== 7)).toEqual([mint(30), mint(31), mint(32), mint(33), mint(34), mint(35)]);
    expect([picked[3], picked[7]].sort()).toEqual([mint(50), mint(60)]);
  });

  it("adds no established lead when the established feed has no candidates", async () => {
    const repo = memoryRepo();
    await runCohort(makeCtx(repo, listFetch([pool(mint(1), "AAA / SOL"), pool(mint(2), "BBB / SOL")], [])));
    expect(repo.checks.map((c) => c.mint)).toEqual([mint(1), mint(2)]);
  });
});

describe("subrequest budget", () => {
  it("sizes the batch so the planned cost stays within the budget", () => {
    const size = batchSize();
    expect(size).toBeGreaterThan(0);
    expect(RUN_OVERHEAD_CALLS + size * CHECK_CALLS).toBeLessThanOrEqual(SUBREQUEST_BUDGET);
    expect(RUN_OVERHEAD_CALLS + (size + 1) * CHECK_CALLS).toBeGreaterThan(SUBREQUEST_BUDGET);
    expect(batchSize(1000)).toBe(3);
    expect(batchSize(RUN_OVERHEAD_CALLS)).toBe(0);
  });

  it("never samples more tokens than the batch and counts its own calls", async () => {
    const many = Array.from({ length: 10 }, (_, i) => pool(mint(i + 1), `T${i} / SOL`));
    const urls: string[] = [];
    const repo = memoryRepo();
    const run = await runCohort(makeCtx(repo, listFetch(many, many, urls)));
    expect(run.sampled).toBe(batchSize());
    expect(urls).toHaveLength(2);
    expect(run.subrequests).toBeLessThanOrEqual(SUBREQUEST_BUDGET);
  });

  it("stops starting checks once the worst case would pass the platform limit", async () => {
    const many = Array.from({ length: 6 }, (_, i) => pool(mint(i + 1), `T${i} / SOL`));
    const ctx = makeCtx(memoryRepo(), listFetch(many, []));
    const heavy = { ...ctx, fetchSnapshot: async (m: string, _s: number, deps: { fetch?: typeof fetch }) => {
      for (let i = 0; i < 26; i++) await deps.fetch!("https://example.invalid/x").catch(() => null);
      return { ...snapshot, mint: m } as MarketSnapshot;
    } };
    heavy.fetch = async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      return url.includes("/trending_pools") ? new Response(JSON.stringify({ data: many })) : new Response("{}");
    };
    const run = await runCohort(heavy);
    expect(run.sampled).toBe(1);
    expect(run.subrequests + CHECK_CALLS_WORST).toBeGreaterThan(SUBREQUEST_LIMIT);
  });
});

describe("scheduled dispatch", () => {
  it("runs the cohort sampler for the cohort cron only", async () => {
    const repo = memoryRepo();
    const seen: string[] = [];
    const deps = {
      repo, now: () => NOW,
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        seen.push(url);
        if (url.includes("/trending_pools")) return new Response(JSON.stringify({ data: [pool(mint(1), "AAA / SOL")] }));
        return new Response("{}", { status: 404 });
      }) as typeof fetch,
      fetchSnapshot: async (m: string) => ({ ...snapshot, mint: m }) as MarketSnapshot,
    };
    await runScheduled(testEnv, COHORT_CRON, deps);
    expect(repo.checks.map((c) => c.source)).toEqual(["cohort"]);
    expect(seen.every((u) => u.includes("/trending_pools") || u.includes("/new_pools"))).toBe(true);

    seen.length = 0;
    const old = Date.parse("2026-12-08T12:00:00Z");
    await repo.insertCheck({
      mint: mint(9), sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p",
      snapshotHash: "h", resultJson: "{}", priceUsd: 1, topPoolAddress: "pool", topPoolReserveUsd: 1,
      createdAt: new Date(old).toISOString(), source: "cohort",
    });
    await runScheduled(testEnv, "0 * * * *", { ...deps, now: () => old + 30 * 3_600_000 });
    expect(seen.some((u) => u.includes("/ohlcv/hour"))).toBe(true);
    expect(seen.some((u) => u.includes("/trending_pools"))).toBe(false);
    expect(repo.checks).toHaveLength(2);
  });
});

describe("benchmark counts cohort rows only", () => {
  it("ignores visitor checks except for their count", async () => {
    const repo = memoryRepo();
    const base = {
      sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p", snapshotHash: "h",
      resultJson: "{}", priceUsd: 1, topPoolAddress: "p", topPoolReserveUsd: 1,
    };
    await repo.insertCheck({ ...base, mint: mint(1), createdAt: "2026-12-08T10:00:00.000Z", source: "cohort" });
    await repo.insertCheck({ ...base, mint: mint(2), createdAt: "2026-12-09T10:00:00.000Z", source: "user" });
    await repo.insertCheck({ ...base, mint: mint(3), createdAt: "2026-12-10T10:00:00.000Z" });
    for (const checkId of [1, 2, 3]) {
      await repo.insertLabel({ checkId, labelledAt: "2026-12-10T11:00:00.000Z", label: "good", drawdownPct: 0, liquidityChangePct: 0, detailsJson: "{}" });
    }
    const app = createApp({ repo: () => repo, now: () => NOW });
    const body = await (await app.request("/benchmark", {}, testEnv)).json<any>();
    expect(body).toMatchObject({
      tokensSampled: 1, labelled: 1, cohorts: 1, from: "2026-12-08", to: "2026-12-08", visitorChecks: 2,
    });
  });
});
