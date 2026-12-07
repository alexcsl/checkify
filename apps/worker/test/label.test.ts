import { describe, expect, it } from "vitest";
import { LABEL_RETRY_MS, MAX_LABELS_PER_RUN, runLabelling } from "../src/label.ts";
import type { CheckRow } from "../src/repo.ts";
import { memoryRepo } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;
const env = { COINGECKO_API_KEY: "test-key" };

function check(mint: string, ageHours: number, over: Partial<CheckRow> = {}): CheckRow {
  return {
    mint, sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p",
    snapshotHash: "h", resultJson: "{}", priceUsd: 1, topPoolAddress: `pool-${mint}`, topPoolReserveUsd: 100_000,
    createdAt: new Date(NOW - ageHours * HOUR).toISOString(), source: "cohort", ...over,
  };
}

interface Scenario { lowPrice: number; reserve: number; roundTripOut: number | null; candles?: number; noBuyRoute?: boolean; poolGone?: boolean }

function fakeFetch(scenarios: Record<string, Scenario>, seen: string[] = []): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    seen.push(url);
    const mintOf = (u: string) => Object.keys(scenarios).find((m) => u.includes(m))!;
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.includes("/ohlcv/hour")) {
      const s = scenarios[mintOf(url)]!;
      const before = Number(new URL(url).searchParams.get("before_timestamp"));
      const list = Array.from({ length: s.candles ?? 30 }, (_, i) => [before - 3600 * (i + 1), 1, 1, s.lowPrice, 1, 1]);
      return json({ data: { attributes: { ohlcv_list: list } } });
    }
    if (url.includes("/pools/")) {
      const s = scenarios[mintOf(url)]!;
      if (s.poolGone) return new Response("{}", { status: 404 });
      return json({ data: { attributes: { reserve_in_usd: String(s.reserve) } } });
    }
    if (url.includes("jup.ag")) {
      const params = new URL(url).searchParams;
      const buying = params.get("outputMint") !== "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
      const mint = buying ? params.get("outputMint")! : params.get("inputMint")!;
      const s = scenarios[mint]!;
      if (buying) return s.noBuyRoute ? new Response("{}", { status: 400 }) : json({ outAmount: "1000000" });
      return s.roundTripOut === null ? new Response("{}", { status: 400 }) : json({ outAmount: String(s.roundTripOut * 1e6) });
    }
    return new Response("{}", { status: 404 });
  };
}

describe("runLabelling", () => {
  it("only picks unlabelled checks aged 24 to 48 hours", async () => {
    const repo = memoryRepo();
    for (const [m, age] of [["young", 10], ["ripe", 30], ["ripe2", 47], ["old", 60]] as const) await repo.insertCheck(check(m, age));
    const ok: Scenario = { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 };
    const run = await runLabelling({
      env, repo, now: () => NOW,
      fetch: fakeFetch({ young: ok, ripe: ok, ripe2: ok, old: ok }),
    });
    expect(run).toEqual({ considered: 2, good: 2, bad: 0, pending: 0 });
    expect(repo.labels.map((l) => l.checkId).sort()).toEqual([2, 3]);
    const again = await runLabelling({ env, repo, now: () => NOW, fetch: fakeFetch({ ripe: ok, ripe2: ok }) });
    expect(again.considered).toBe(0);
  });

  it("applies the bench rules: drawdown, round-trip loss and liquidity", async () => {
    const repo = memoryRepo();
    for (const m of ["dd", "loss", "liq", "fine"]) await repo.insertCheck(check(m, 30));
    const fine: Scenario = { lowPrice: 0.8, reserve: 90_000, roundTripOut: 450 };
    const run = await runLabelling({
      env, repo, now: () => NOW,
      fetch: fakeFetch({
        dd: { ...fine, lowPrice: 0.4 },
        loss: { ...fine, roundTripOut: 400 },
        liq: { ...fine, reserve: 20_000 },
        fine,
      }),
    });
    expect(run).toMatchObject({ good: 1, bad: 3 });
    const byMint = (m: string) => repo.labels.find((l) => l.checkId === repo.checks.find((c) => c.mint === m)!.id)!;
    expect(byMint("fine").label).toBe("good");
    expect(byMint("dd").label).toBe("bad");
    expect(byMint("dd").drawdownPct).toBe(60);
    expect(byMint("loss").label).toBe("bad");
    expect(JSON.parse(byMint("loss").detailsJson).roundTripLossPct).toBe(20);
    expect(byMint("liq").label).toBe("bad");
    expect(byMint("liq").liquidityChangePct).toBe(-80);
  });

  it("leaves a check unlabelled when a measure is missing so it is retried", async () => {
    const repo = memoryRepo();
    await repo.insertCheck(check("noroute", 30));
    const run = await runLabelling({
      env, repo, now: () => NOW,
      fetch: fakeFetch({ noroute: { lowPrice: 0.9, reserve: 95_000, roundTripOut: null } }),
    });
    expect(run).toEqual({ considered: 1, good: 0, bad: 0, pending: 1 });
    expect(repo.labels).toHaveLength(0);
  });

  it("asks CoinGecko to pad hours with no trades", async () => {
    const repo = memoryRepo();
    await repo.insertCheck(check("quiet", 30));
    const seen: string[] = [];
    await runLabelling({
      env, repo, now: () => NOW,
      fetch: fakeFetch({ quiet: { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 } }, seen),
    });
    const ohlcv = new URL(seen.find((u) => u.includes("/ohlcv/hour"))!);
    expect(ohlcv.searchParams.get("include_empty_intervals")).toBe("true");
  });

  it("labels a token with no buy route and a removed or drained pool as dead", async () => {
    const repo = memoryRepo();
    for (const m of ["gone", "drained", "routeless"]) await repo.insertCheck(check(m, 30));
    const run = await runLabelling({
      env, repo, now: () => NOW,
      fetch: fakeFetch({
        gone: { lowPrice: 0.9, reserve: 0, roundTripOut: null, noBuyRoute: true, poolGone: true },
        drained: { lowPrice: 0.9, reserve: 1_000, roundTripOut: null, noBuyRoute: true },
        routeless: { lowPrice: 0.9, reserve: 95_000, roundTripOut: null, noBuyRoute: true },
      }),
    });
    expect(run).toEqual({ considered: 3, good: 0, bad: 2, pending: 1 });
    const byMint = (m: string) => repo.labels.find((l) => l.checkId === repo.checks.find((c) => c.mint === m)!.id);
    expect(byMint("gone")!.label).toBe("bad");
    expect(JSON.parse(byMint("gone")!.detailsJson).reasons).toEqual([expect.stringMatching(/^dead token:/)]);
    expect(byMint("drained")!.label).toBe("bad");
    expect(byMint("routeless")).toBeUndefined();
  });

  it("backs off retries of an unknown label to once every few hours", async () => {
    const repo = memoryRepo();
    await repo.insertCheck(check("flaky", 26));
    const missing = { flaky: { lowPrice: 0.9, reserve: 95_000, roundTripOut: null } };
    const first = await runLabelling({ env, repo, now: () => NOW, fetch: fakeFetch(missing) });
    expect(first.pending).toBe(1);
    expect(repo.labelAttempts.get(1)).toEqual({ attempts: 1, lastAttemptAt: new Date(NOW).toISOString() });
    const soon = await runLabelling({ env, repo, now: () => NOW + HOUR, fetch: fakeFetch(missing) });
    expect(soon.considered).toBe(0);
    const later = await runLabelling({
      env, repo, now: () => NOW + LABEL_RETRY_MS,
      fetch: fakeFetch({ flaky: { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 } }),
    });
    expect(later).toMatchObject({ considered: 1, good: 1 });
  });

  it("needs at least 12 hourly candles to measure drawdown", async () => {
    const repo = memoryRepo();
    await repo.insertCheck(check("thin", 30));
    await repo.insertCheck(check("silent", 30));
    const run = await runLabelling({
      env, repo, now: () => NOW,
      fetch: fakeFetch({
        thin: { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490, candles: 12 },
        silent: { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490, candles: 3 },
      }),
    });
    expect(run).toEqual({ considered: 2, good: 1, bad: 0, pending: 1 });
    expect(repo.labels[0]!.drawdownPct).toBe(10);
  });

  it("labels one check per mint, ignoring repeat checks of a labelled mint", async () => {
    const repo = memoryRepo();
    for (const age of [40, 35, 30]) await repo.insertCheck(check("spam", age));
    await repo.insertCheck(check("other", 30));
    const ok: Scenario = { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 };
    const run = await runLabelling({ env, repo, now: () => NOW, fetch: fakeFetch({ spam: ok, other: ok }) });
    expect(run.considered).toBe(2);
    expect(repo.labels.map((l) => l.checkId).sort()).toEqual([1, 4]);
    const again = await runLabelling({ env, repo, now: () => NOW, fetch: fakeFetch({ spam: ok, other: ok }) });
    expect(again.considered).toBe(0);
  });

  it("caps work per run", async () => {
    const repo = memoryRepo();
    const scenarios: Record<string, Scenario> = {};
    for (let i = 0; i < MAX_LABELS_PER_RUN + 5; i++) {
      const m = `m${String(i).padStart(2, "0")}`;
      scenarios[m] = { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 };
      await repo.insertCheck(check(m, 47 - i * 0.5));
    }
    const run = await runLabelling({ env, repo, now: () => NOW, fetch: fakeFetch(scenarios) });
    expect(run.considered).toBe(MAX_LABELS_PER_RUN);
    expect(repo.labels).toHaveLength(MAX_LABELS_PER_RUN);
  });

  it("passes an AbortSignal timeout on every upstream fetch", async () => {
    const repo = memoryRepo();
    await repo.insertCheck(check("sig", 30));
    const signals: (AbortSignal | null | undefined)[] = [];
    const base = fakeFetch({ sig: { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 } });
    const spy: typeof fetch = (input, init) => {
      signals.push(init?.signal);
      return base(input, init);
    };
    const run = await runLabelling({ env, repo, now: () => NOW, fetch: spy });
    expect(run).toEqual({ considered: 1, good: 1, bad: 0, pending: 0 });
    expect(signals).toHaveLength(4);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("stops labelling further checks once the 40-fetch per-run budget is reached so remaining checks retry next run", async () => {
    const repo = memoryRepo();
    const scenarios: Record<string, Scenario> = {};
    for (let i = 0; i < 10; i++) {
      const m = `b${String(i).padStart(2, "0")}`;
      scenarios[m] = { lowPrice: 0.9, reserve: 95_000, roundTripOut: 490 };
      await repo.insertCheck(check(m, 47 - i * 0.5));
    }
    const base = fakeFetch(scenarios);
    let fetches = 0;
    const fallbackFetch: typeof fetch = (input, init) => {
      fetches++;
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("lite-api.jup.ag")) return Promise.resolve(new Response("{}", { status: 500 }));
      return base(input, init);
    };
    const keyedEnv = { COINGECKO_API_KEY: "test-key", JUPITER_API_KEY: "jup-key" };
    const first = await runLabelling({ env: keyedEnv, repo, now: () => NOW, fetch: fallbackFetch, limit: 10 });
    expect(fetches).toBe(36);
    expect(first).toEqual({ considered: 6, good: 6, bad: 0, pending: 0 });
    expect(repo.labels).toHaveLength(6);
    expect(repo.labelAttempts.size).toBe(0);

    const second = await runLabelling({ env: keyedEnv, repo, now: () => NOW, fetch: fallbackFetch, limit: 10 });
    expect(second).toEqual({ considered: 4, good: 4, bad: 0, pending: 0 });
    expect(repo.labels).toHaveLength(10);
  });
});
