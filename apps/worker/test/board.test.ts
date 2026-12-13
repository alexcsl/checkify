import { describe, expect, it } from "vitest";
import type { Signal, Verdict } from "@checkify/core";
import { createApp } from "../src/app.ts";
import { boardItem, shortReason } from "../src/board.ts";
import type { CheckRow } from "../src/repo.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;
const mintOf = (n: number) => `${"A".repeat(40)}${String(n).padStart(4, "1")}`.replace(/0/g, "1");

function signal(id: Signal["id"], status: Signal["status"], reason: string): Signal {
  return { id, status, value: null, threshold: "", reason, source: "coingecko", endpoint: "/x" };
}

function row(over: {
  mint: string; verdict: Verdict; hoursAgo: number; source?: "user" | "cohort"; lossPct?: number; signals?: Signal[];
  symbol?: string | null; rwaAssetType?: string | null;
}): CheckRow {
  const loss = over.lossPct ?? 2;
  const result = {
    mint: over.mint,
    sizeUsd: 500,
    verdict: over.verdict,
    confidence: "medium",
    roundTrips: [
      { multiplier: 1, inUsd: 500, outUsd: 500 * (1 - loss / 100), lossPct: loss, buyRoute: [], sellRoute: [], quotedAt: "" },
      { multiplier: 3, inUsd: 1500, outUsd: 1400, lossPct: 6.6, buyRoute: [], sellRoute: [], quotedAt: "" },
    ],
    signals: over.signals ?? [],
  };
  return {
    mint: over.mint,
    sizeUsd: 500,
    verdict: over.verdict,
    confidence: "medium",
    engineVersion: "e",
    policyVersion: "p",
    snapshotHash: "h",
    resultJson: JSON.stringify(result),
    priceUsd: 1,
    topPoolAddress: null,
    topPoolReserveUsd: null,
    createdAt: new Date(NOW - over.hoursAgo * HOUR).toISOString(),
    source: over.source ?? "cohort",
    symbol: over.symbol === undefined ? "TKN" : over.symbol,
    name: "Token",
    rwaAssetType: over.rwaAssetType ?? null,
  };
}

function setup() {
  const repo = memoryRepo();
  const clock = { now: NOW };
  const app = createApp({
    repo: () => repo,
    now: () => clock.now,
    fetchSnapshot: async () => recorded(BONK).snapshot,
  });
  const get = (path: string) => app.request(path, { headers: { "cf-connecting-ip": "1.1.1.1" } }, testEnv);
  return { repo, clock, get };
}

describe("GET /board", () => {
  it("returns the latest cohort check per mint from the last 48h with the board shape", async () => {
    const { repo, get } = setup();
    const a = mintOf(1);
    const b = mintOf(2);
    await repo.insertCheck(row({ mint: a, verdict: "holds", hoursAgo: 10 }));
    await repo.insertCheck(row({
      mint: a, verdict: "fails", hoursAgo: 2, lossPct: 22.3,
      signals: [
        signal("volume_concentration", "fail", "Context only signal."),
        signal("turnover", "caution", "Turnover is high."),
        signal("exit_test", "fail", "A $500 round trip loses 22.3%. More text follows here."),
      ],
    }));
    await repo.insertCheck(row({ mint: b, verdict: "holds", hoursAgo: 1, symbol: null }));
    await repo.insertCheck(row({ mint: mintOf(3), verdict: "fails", hoursAgo: 49 }));
    await repo.insertCheck(row({ mint: mintOf(4), verdict: "fails", hoursAgo: 1, source: "user" }));

    const res = await get("/board");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    const body = (await res.json()) as { filter: string; total: number; windowHours: number; attribution: { text: string }; items: Record<string, unknown>[] };
    expect(body.filter).toBe("all");
    expect(body.windowHours).toBe(48);
    expect(body.attribution.text).toBe("Powered by CoinGecko");
    expect(body.total).toBe(2);
    expect(body.items.map((i) => i.mint)).toEqual([b, a]);
    expect(body.items[1]).toEqual({
      mint: a,
      symbol: "TKN",
      name: "Token",
      verdict: "fails",
      confidence: "medium",
      sizeUsd: 500,
      exitLossPct: 22.3,
      exitOutUsd: 388.5,
      curve: [
        { inUsd: 500, lossPct: 22.3, outUsd: 388.5 },
        { inUsd: 1500, lossPct: 6.6, outUsd: 1400 },
      ],
      reason: "A $500 round trip loses 22.3%.",
      reasonSignal: "exit_test",
      checkedAt: new Date(NOW - 2 * HOUR).toISOString(),
      rwaAssetType: null,
    });
    expect(body.items[0]).toMatchObject({ symbol: null, verdict: "holds", reason: null, reasonSignal: null });
  });

  it("filters by verdict and tokenized assets, and caps the limit", async () => {
    const { repo, get } = setup();
    const legacyReason = "CoinGecko lists this token as a tokenized stock. Its issuer can freeze accounts, which is standard.";
    await repo.insertCheck(row({ mint: mintOf(1), verdict: "fails", hoursAgo: 1 }));
    await repo.insertCheck(row({ mint: mintOf(2), verdict: "holds", hoursAgo: 1 }));
    await repo.insertCheck(row({
      mint: mintOf(3), verdict: "caution", hoursAgo: 1, signals: [signal("authorities", "caution", legacyReason)],
    }));
    await repo.insertCheck(row({ mint: mintOf(4), verdict: "holds", hoursAgo: 1, rwaAssetType: "stock" }));
    await repo.insertCheck(row({ mint: mintOf(5), verdict: "insufficient", hoursAgo: 1 }));

    const items = async (q: string) =>
      ((await (await get(`/board${q}`)).json()) as { items: { mint: string; verdict: string; rwaAssetType: string | null }[] }).items;
    expect((await items("?filter=fails")).map((i) => i.mint)).toEqual([mintOf(1)]);
    expect((await items("?filter=holds")).map((i) => i.mint)).toEqual([mintOf(4), mintOf(2)]);
    expect((await items("?filter=caution")).map((i) => i.mint)).toEqual([mintOf(3)]);
    expect((await items("?filter=insufficient")).map((i) => i.mint)).toEqual([mintOf(5)]);
    const rwa = await items("?filter=rwa");
    expect(rwa.map((i) => [i.mint, i.rwaAssetType])).toEqual([[mintOf(4), "stock"], [mintOf(3), "stock"]]);
    const all = await items("?limit=5000");
    expect(all).toHaveLength(5);
    expect(all[all.length - 1]!.mint).toBe(mintOf(5));
    expect(await items("?filter=all&limit=2")).toHaveLength(2);
  });

  it("rejects unknown filters and bad limits", async () => {
    const { get } = setup();
    expect((await get("/board?filter=moon")).status).toBe(400);
    expect((await get("/board?limit=0")).status).toBe(400);
    expect((await get("/board?limit=abc")).status).toBe(400);
  });

  it("caches the board for 60 seconds across filters", async () => {
    const { repo, get, clock } = setup();
    await repo.insertCheck(row({ mint: mintOf(1), verdict: "fails", hoursAgo: 1 }));
    const first = await get("/board");
    expect(first.headers.get("x-checkify-cache")).toBe("miss");

    await repo.insertCheck(row({ mint: mintOf(2), verdict: "fails", hoursAgo: 0 }));
    clock.now = NOW + 59_000;
    const second = await get("/board?filter=fails");
    expect(second.headers.get("x-checkify-cache")).toBe("hit");
    expect(((await second.json()) as { total: number }).total).toBe(1);

    clock.now = NOW + 61_000;
    const third = await get("/board");
    expect(third.headers.get("x-checkify-cache")).toBe("miss");
    expect(((await third.json()) as { total: number }).total).toBe(2);
  });
});

describe("board helpers", () => {
  it("shortens long reasons at a word boundary", () => {
    const long = `${"word ".repeat(60)}end.`;
    const out = shortReason(long);
    expect(out.length).toBeLessThanOrEqual(140);
    expect(out.endsWith("...")).toBe(true);
    expect(shortReason("Short one. Second sentence.")).toBe("Short one.");
  });

  it("keeps the issuer control in tokenized asset reasons", () => {
    expect(shortReason("CoinGecko lists this token as a tokenized stock. Its issuer can freeze accounts, mint new tokens, which is standard for regulated tokenized assets but means the issuer, not the market, has final control.")).toBe(
      "Tokenized stock; its issuer can freeze accounts, mint new tokens, which is standard for regulated tokenized assets but means the issuer...",
    );
    expect(shortReason("CoinGecko lists this token as a tokenized stock. Its on-chain mint authorities could not be read right now, so issuer controls could not be verified.")).toBe(
      "Tokenized stock; its on-chain mint authorities could not be read right now, so issuer controls could not be verified.",
    );
  });

  it("puts the issuer control on the board card for a tokenized stock", () => {
    const reason = "CoinGecko lists this token as a tokenized stock. Its issuer can freeze accounts, which is standard for regulated tokenized assets but means the issuer, not the market, has final control.";
    const item = boardItem({
      id: 1, mint: mintOf(1), sizeUsd: 500, verdict: "caution", confidence: "medium", symbol: "MSFTx", name: "Microsoft xStock",
      rwaAssetType: null, createdAt: "2026-12-10T00:00:00.000Z", resultJson: JSON.stringify({ signals: [signal("authorities", "caution", reason)] }),
    });
    expect(item.reason).toBe("Tokenized stock; its issuer can freeze accounts, which is standard for regulated tokenized assets but means the issuer, not the market...");
    expect(item.reasonSignal).toBe("authorities");
    expect(item.rwaAssetType).toBe("stock");
  });

  it("picks deciding reason by priority: exit_test, authorities, then signalOrder", () => {
    const base = {
      id: 1, mint: mintOf(1), sizeUsd: 500, verdict: "fails", confidence: "high",
      symbol: "TKN", name: "Token", rwaAssetType: null, createdAt: "2026-12-10T00:00:00.000Z",
    };
    const withExit = boardItem({
      ...base,
      resultJson: JSON.stringify({
        signals: [
          signal("round_trip_wallets", "fail", "Wallets trade in circles."),
          signal("size_uniformity", "fail", "Trade sizes look scripted."),
          signal("authorities", "fail", "Freeze authority is active."),
          signal("liquidity_age", "fail", "Pool is thin."),
          signal("exit_test", "fail", "Exit loses 100%."),
        ],
      }),
    });
    expect(withExit.reasonSignal).toBe("exit_test");
    expect(withExit.reason).toBe("Exit loses 100%.");

    const withAuth = boardItem({
      ...base,
      resultJson: JSON.stringify({
        signals: [
          signal("size_uniformity", "fail", "Trade sizes look scripted."),
          signal("liquidity_age", "fail", "Pool is thin."),
          signal("authorities", "fail", "Freeze authority is active."),
          signal("exit_test", "pass", "Exit holds."),
        ],
      }),
    });
    expect(withAuth.reasonSignal).toBe("authorities");
    expect(withAuth.reason).toBe("Freeze authority is active.");

    const withLiquidity = boardItem({
      ...base,
      resultJson: JSON.stringify({
        signals: [
          signal("round_trip_wallets", "fail", "Wallets trade in circles."),
          signal("size_uniformity", "fail", "Trade sizes look scripted."),
          signal("liquidity_age", "fail", "Pool is thin."),
          signal("authorities", "pass", "Revoked."),
          signal("exit_test", "pass", "Exit holds."),
        ],
      }),
    });
    expect(withLiquidity.reasonSignal).toBe("liquidity_age");
    expect(withLiquidity.reason).toBe("Pool is thin.");
  });

  it("floors exitOutUsd and curve outUsd to the cent when outUsd is below inUsd", () => {
    const item = boardItem({
      id: 1, mint: mintOf(1), sizeUsd: 500, verdict: "holds", confidence: "high",
      symbol: "TKN", name: "Token", rwaAssetType: null, createdAt: "2026-12-10T00:00:00.000Z",
      resultJson: JSON.stringify({
        roundTrips: [
          { multiplier: 0.5, inUsd: 250, outUsd: 250.006, lossPct: -0.0024, buyRoute: [], sellRoute: [], quotedAt: "" },
          { multiplier: 1, inUsd: 500, outUsd: 499.996, lossPct: 0.0008, buyRoute: [], sellRoute: [], quotedAt: "" },
          { multiplier: 3, inUsd: 1500, outUsd: 1499.996, lossPct: 0.0003, buyRoute: [], sellRoute: [], quotedAt: "" },
        ],
      }),
    });
    expect(item.exitOutUsd).toBe(499.99);
    expect(item.curve).toEqual([
      { inUsd: 250, lossPct: -0, outUsd: 250.01 },
      { inUsd: 500, lossPct: 0, outUsd: 499.99 },
      { inUsd: 1500, lossPct: 0, outUsd: 1499.99 },
    ]);
  });

  it("places dead tokens losing 95% or more after live tokens with partial losses in default board sort", async () => {
    const { repo, get } = setup();
    const holds = mintOf(11);
    const partialFail = mintOf(12);
    const dead95 = mintOf(13);
    const dead100 = mintOf(14);
    const insuff = mintOf(15);
    await repo.insertCheck(row({ mint: holds, verdict: "holds", hoursAgo: 5, lossPct: 1 }));
    await repo.insertCheck(row({ mint: partialFail, verdict: "fails", hoursAgo: 4, lossPct: 40 }));
    await repo.insertCheck(row({ mint: dead95, verdict: "fails", hoursAgo: 3, lossPct: 95 }));
    await repo.insertCheck(row({ mint: dead100, verdict: "fails", hoursAgo: 2, lossPct: 100 }));
    await repo.insertCheck(row({ mint: insuff, verdict: "insufficient", hoursAgo: 1, lossPct: 2 }));

    const body = (await (await get("/board")).json()) as { items: { mint: string }[] };
    expect(body.items.map((i) => i.mint)).toEqual([partialFail, holds, dead100, dead95, insuff]);
  });

  it("reports null exit dollars and loss when Jupiter has no single sell route", () => {
    const item = boardItem({
      id: 1, mint: mintOf(1), sizeUsd: 500, verdict: "fails", confidence: "high",
      symbol: "TKN", name: "Token", rwaAssetType: null, createdAt: "2026-12-10T00:00:00.000Z",
      resultJson: JSON.stringify({
        roundTrips: [
          { multiplier: 1, inUsd: 500, outUsd: 480.5, lossPct: 3.9, buyRoute: [], sellRoute: [], quotedAt: "" },
          { multiplier: 3, inUsd: 1500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth", buyRoute: [], sellRoute: [], quotedAt: "" },
        ],
      }),
    });
    expect(item.exitOutUsd).toBe(480.5);
    expect(item.curve).toEqual([
      { inUsd: 500, lossPct: 3.9, outUsd: 480.5 },
      { inUsd: 1500, lossPct: null, outUsd: null },
    ]);
    const none = boardItem({
      id: 2, mint: mintOf(2), sizeUsd: 500, verdict: "fails", confidence: "high",
      symbol: "TKN", name: "Token", rwaAssetType: null, createdAt: "2026-12-10T00:00:00.000Z",
      resultJson: JSON.stringify({
        roundTrips: [{ multiplier: 1, inUsd: 500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth", buyRoute: [], sellRoute: [], quotedAt: "" }],
      }),
    });
    expect(none.exitOutUsd).toBeNull();
    expect(none.exitLossPct).toBeNull();
  });

  it("survives a malformed result", () => {
    const item = boardItem({
      id: 1, mint: mintOf(1), sizeUsd: 500, verdict: "fails", confidence: "low", resultJson: "{",
      symbol: null, name: null, rwaAssetType: null, createdAt: "2026-12-10T00:00:00.000Z",
    });
    expect(item).toMatchObject({ exitLossPct: null, reason: null, rwaAssetType: null });
  });
});

describe("GET /stats", () => {
  it("counts checks, tokens, cohort tokens, labels and counters, cached for 60 seconds", async () => {
    const { repo, get, clock } = setup();
    await repo.insertCheck(row({ mint: mintOf(1), verdict: "fails", hoursAgo: 1 }));
    await repo.insertCheck(row({ mint: mintOf(1), verdict: "fails", hoursAgo: 0 }));
    await repo.insertCheck(row({ mint: mintOf(2), verdict: "holds", hoursAgo: 1, source: "user" }));
    await repo.insertLabel({ checkId: 1, labelledAt: "", label: "bad", drawdownPct: null, liquidityChangePct: null, detailsJson: "{}" });
    await repo.bumpCounter("swaps_built");
    await repo.bumpCounter("portfolio_checks");
    await repo.bumpCounter("portfolio_checks");

    const res = await get("/stats");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("x-checkify-cache")).toBe("miss");
    expect(await res.json()).toEqual({
      totalChecks: 3,
      distinctTokens: 2,
      cohortTokens: 1,
      labels: 1,
      swapsBuilt: 1,
      portfolioChecks: 2,
      telegramChecks: 0,
      watches: 0,
      asOf: new Date(NOW).toISOString(),
    });

    await repo.insertCheck(row({ mint: mintOf(3), verdict: "holds", hoursAgo: 0 }));
    clock.now = NOW + 30_000;
    const cached = await get("/stats");
    expect(cached.headers.get("x-checkify-cache")).toBe("hit");
    expect(((await cached.json()) as { totalChecks: number }).totalChecks).toBe(3);

    clock.now = NOW + 61_000;
    expect(((await (await get("/stats")).json()) as { totalChecks: number }).totalChecks).toBe(4);
  });
});

describe("check logging", () => {
  it("stores the token symbol, name and tokenized asset type with each check", async () => {
    const { repo, get } = setup();
    expect((await get(`/check?mint=${BONK}`)).status).toBe(200);
    const snap = recorded(BONK).snapshot;
    expect(repo.checks[0]).toMatchObject({ symbol: snap.token?.symbol, name: snap.token?.name, rwaAssetType: null });
  });
});
