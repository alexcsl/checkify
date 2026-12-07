import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getAddressDecoder } from "@solana/addresses";
import type { MarketSnapshot } from "@checkify/core";
import { createApp } from "../src/app.ts";
import { ACTION_ICON, buyable, describeCheck, RECENT_VERDICT_MS } from "../src/actions.ts";
import type { CheckResponse } from "../src/check.ts";
import { GLOBAL_LIMIT_PER_MINUTE, RATE_LIMIT_PER_MINUTE } from "../src/check.ts";
import { SWAP_LIMIT_PER_MINUTE } from "../src/swap.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const TAKER = "GsbwXfJraMomNxBcjYLcG3mxkBUiyWXAB32fGbSMQRdW";
const buildFixture = readFileSync(join(import.meta.dirname, "fixtures", "jupiter-build-bonk.json"), "utf8");

const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.host === "api.jup.ag") {
    if (url.pathname.endsWith("/order")) return Response.json({ outAmount: "1500000000" });
    return new Response(buildFixture, { status: 200 });
  }
  const rpc = JSON.parse(String(init?.body)) as { params: [string, { encoding: string }] };
  if (rpc.params[1].encoding === "jsonParsed") return Response.json({ result: { value: { owner: "x", data: { parsed: { type: "mint", info: { decimals: 5 } } } } } });
  return Response.json({ result: { value: null } });
}) as typeof fetch;

function appWith() {
  const snapshot = recorded(BONK).snapshot;
  return createApp({ repo: () => memoryRepo(), now: () => NOW, fetchSnapshot: async () => snapshot, fetch: fakeFetch });
}

function base(verdict: CheckResponse["verdict"]): CheckResponse {
  return {
    mint: BONK, sizeUsd: 500, verdict, confidence: "high",
    roundTrips: [{ multiplier: 1, inUsd: 500, outUsd: 470, lossPct: 6 } as never],
    signals: [
      { id: "x", status: verdict === "fails" ? "fail" : "pass", reason: "Top wallets made most of the volume." } as never,
      { id: "exit_test", status: "pass", reason: "Exit measured." } as never,
    ],
    sample: {} as never, asOf: "2026-12-10T12:00:00Z", engineVersion: "1", policyVersion: "1",
    token: { symbol: "BONK", name: "Bonk" }, trades: [], attribution: { text: "Powered by CoinGecko", url: "https://www.coingecko.com/en/api" },
  };
}

describe("Blink helpers", () => {
  it("offers buys only on holds and caution", () => {
    expect(buyable(base("holds"))).toBe(true);
    expect(buyable(base("caution"))).toBe(true);
    expect(buyable(base("fails"))).toBe(false);
    expect(buyable(base("insufficient"))).toBe(false);
  });

  it("offers no buy when the exit test was not measured", () => {
    const unmeasured = { ...base("caution"), signals: [{ id: "exit_test", status: "insufficient" } as never] };
    expect(buyable(unmeasured)).toBe(false);
    expect(buyable({ verdict: "holds", exitStatus: "pass" })).toBe(true);
    expect(buyable({ verdict: "holds", exitStatus: "insufficient" })).toBe(false);
    expect(buyable({ verdict: "holds" })).toBe(false);
  });

  it("writes a plain-dollar exit line and the failing reason", () => {
    const d = describeCheck(base("fails"));
    expect(d.title).toBe("Checkify: BONK, Market fails");
    expect(d.description).toContain("returns $470.00 (-6.0%)");
    expect(d.description).toContain("Failed: Top wallets made most of the volume.");
    expect(d.description).toContain("does not offer a buy");
    expect(d.description).toContain("Powered by CoinGecko");
  });

  it("floors dollars back without float drift so 499.14 stays $499.14", () => {
    const r = { ...base("holds"), roundTrips: [{ multiplier: 1, inUsd: 500, outUsd: 499.13999999999993, lossPct: 0.172 } as never] };
    expect(describeCheck(r).description).toContain("returns $499.14 (-0.17%)");
  });

  it("says there is no single sell route when the bought amount exceeds pool depth", () => {
    const trip = { multiplier: 1, inUsd: 500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth" };
    const r = {
      ...base("caution"),
      roundTrips: [trip as never],
      signals: [{ id: "exit_test", status: "insufficient", reason: "Exit not measured." } as never],
    };
    const d = describeCheck(r);
    expect(d.description).toContain("Selling this size straight back has no single route at current pool depth.");
    expect(d.description).not.toContain("NaN");
    expect(d.description).not.toContain("$0");
    expect(d.description).toContain("Checkify does not offer a buy on this verdict.");
    expect(buyable(r)).toBe(false);
  });
});

describe("Solana Actions endpoints", () => {
  it("serves actions.json with action CORS headers", async () => {
    const res = await appWith().request("/actions.json", {}, testEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("x-action-version")).toBeTruthy();
    expect(res.headers.get("x-blockchain-ids")).toContain("solana:");
    expect(await res.json()).toEqual({ rules: [{ pathPattern: "/actions/**", apiPath: "/actions/**" }] });
    const pre = await appWith().request("/actions/check", { method: "OPTIONS" }, testEnv);
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("rejects a missing mint with an ActionError body", async () => {
    const res = await appWith().request("/actions/check", {}, testEnv);
    expect(res.status).toBe(400);
    expect(typeof ((await res.json()) as { message: string }).message).toBe("string");
  });

  it("returns an action whose buttons match the verdict, and POST agrees", async () => {
    const app = appWith();
    const get = await app.request(`/actions/check?mint=${BONK}&size=100`, {}, testEnv);
    expect(get.status).toBe(200);
    const action = (await get.json()) as { type: string; icon: string; title: string; label: string; disabled: boolean; links?: { actions: { href: string }[] } };
    expect(action.type).toBe("action");
    expect(action.icon).toBe(ACTION_ICON);
    expect(action.title).toMatch(/^Checkify: /);
    const post = await app.request(
      `/actions/check?mint=${BONK}&size=100`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: TAKER }) },
      testEnv,
    );
    if (action.disabled) {
      expect(action.links).toBeUndefined();
      expect(post.status).toBe(403);
    } else {
      expect(action.links!.actions.length).toBe(4);
      expect(action.links!.actions[0]!.href).toContain(`mint=${BONK}`);
      expect(post.status).toBe(200);
      const body = (await post.json()) as { type: string; transaction: string; message: string };
      expect(body.type).toBe("transaction");
      expect(body.transaction.length).toBeGreaterThan(100);
      expect(body.message).toContain("$100");
    }
  });

  it("rejects a POST without a valid account", async () => {
    const res = await appWith().request(
      `/actions/check?mint=${BONK}&size=100`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: "nope" }) },
      testEnv,
    );
    expect(res.status).toBe(400);
  });

  it("rejects an out-of-range size on GET instead of silently changing it", async () => {
    const res = await appWith().request(`/actions/check?mint=${BONK}&size=5`, {}, testEnv);
    expect(res.status).toBe(400);
    expect(res.headers.get("x-action-version")).toBeTruthy();
  });

  it("allows the X-Accept action headers in preflight", async () => {
    const pre = await appWith().request("/actions/check", { method: "OPTIONS" }, testEnv);
    expect(pre.headers.get("access-control-allow-headers")).toContain("X-Accept-Action-Version");
    expect(pre.headers.get("access-control-allow-headers")).toContain("X-Accept-Blockchain-Ids");
  });

  const recentRow = (resultJson?: string) =>
    ({ id: 1, mint: BONK, verdict: "holds", sizeUsd: 500, createdAt: new Date(NOW - 60_000).toISOString(), resultJson }) as never;
  const measured = JSON.stringify({ signals: [{ id: "exit_test", status: "pass" }] });
  const post = (app: ReturnType<typeof createApp>, account: string, size = 100, ip = "9.9.9.9") =>
    app.request(
      `/actions/check?mint=${BONK}&size=${size}`,
      { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ account }) },
      testEnv,
    );

  it("re-runs the full check when the recent verdict lacks exit-test info", async () => {
    const repo = memoryRepo();
    repo.checks.push(recentRow());
    let snapshots = 0;
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetch: fakeFetch,
      fetchSnapshot: async () => {
        snapshots++;
        return recorded(BONK).snapshot;
      },
    });
    await post(app, TAKER);
    expect(snapshots).toBe(1);
  });

  it("keys Blink swap limits on the wallet account, not the shared proxy IP", async () => {
    const repo = memoryRepo();
    repo.checks.push(recentRow(measured));
    const app = createApp({ repo: () => repo, now: () => NOW, fetch: fakeFetch, fetchSnapshot: async () => recorded(BONK).snapshot });
    const accounts = Array.from({ length: SWAP_LIMIT_PER_MINUTE + 2 }, (_, i) => getAddressDecoder().decode(new Uint8Array(32).fill(i + 1)));
    for (const a of accounts) expect((await post(app, a)).status).toBe(200);
    const statuses: number[] = [];
    for (let i = 0; i <= SWAP_LIMIT_PER_MINUTE; i++) statuses.push((await post(app, TAKER)).status);
    expect(statuses.slice(0, SWAP_LIMIT_PER_MINUTE).every((s) => s === 200)).toBe(true);
    expect(statuses[SWAP_LIMIT_PER_MINUTE]).toBe(429);
  });

  it("skips the per-IP check limit on Blink GETs but keeps global limits", async () => {
    const app = appWith();
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE + 3; i++) {
      const res = await app.request(`/actions/check?mint=${BONK}&size=${100 + i}`, { headers: { "cf-connecting-ip": "8.8.8.8" } }, testEnv);
      expect(res.status).toBe(200);
    }
    const repo = memoryRepo();
    const window = Math.floor(NOW / 60_000);
    repo.hits.set(`global:${window}`, GLOBAL_LIMIT_PER_MINUTE);
    const capped = createApp({ repo: () => repo, now: () => NOW, fetch: fakeFetch, fetchSnapshot: async () => recorded(BONK).snapshot });
    expect((await capped.request(`/actions/check?mint=${BONK}&size=100`, {}, testEnv)).status).toBe(429);
  });

  it("builds from a recent buyable verdict at a larger size without re-running the check", async () => {
    const repo = memoryRepo();
    repo.checks.push(recentRow(measured));
    let snapshots = 0;
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetch: fakeFetch,
      fetchSnapshot: async () => {
        snapshots++;
        throw new Error("should not run");
      },
    });
    const res = await app.request(
      `/actions/check?mint=${BONK}&size=100`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: TAKER }) },
      testEnv,
    );
    expect(res.status).toBe(200);
    expect(snapshots).toBe(0);
  });

  it("returns an ActionError with CORS headers when the check throws", async () => {
    const app = createApp({
      repo: () => memoryRepo(),
      now: () => NOW,
      fetch: fakeFetch,
      fetchSnapshot: async () => {
        throw new Error("boom");
      },
    });
    const res = await app.request(`/actions/check?mint=${BONK}&size=100`, {}, testEnv);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(typeof ((await res.json()) as { message: string }).message).toBe("string");
  });

  it("re-runs the check when a prior buyable verdict is older than 60 seconds", async () => {
    expect(RECENT_VERDICT_MS).toBe(60_000);
    const repo = memoryRepo();
    repo.checks.push({
      id: 1, mint: BONK, verdict: "holds", sizeUsd: 500,
      createdAt: new Date(NOW - 61_000).toISOString(), resultJson: measured,
    } as never);
    const bonk = recorded(BONK).snapshot;
    const failing: MarketSnapshot = {
      ...bonk,
      token: { ...bonk.token!, freezeAuthority: "ActiveAuth1111111111111111111111111111111111" },
    };
    let snapshots = 0;
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetch: fakeFetch,
      fetchSnapshot: async () => {
        snapshots++;
        return failing;
      },
    });
    const res = await post(app, TAKER, 100);
    expect(res.status).toBe(403);
    expect(snapshots).toBe(1);
    expect(await res.json()).toEqual({
      message: "This token's check is Market fails at $100. Checkify does not build buys on it.",
    });
  });

  it("rejects POST /actions/check with 403 when the token fails or exit_test is insufficient", async () => {
    const bonk = recorded(BONK).snapshot;
    const failing: MarketSnapshot = {
      ...bonk,
      token: { ...bonk.token!, freezeAuthority: "ActiveAuth1111111111111111111111111111111111" },
    };
    const failApp = createApp({ repo: () => memoryRepo(), now: () => NOW, fetch: fakeFetch, fetchSnapshot: async () => failing });
    const failRes = await post(failApp, TAKER, 100);
    expect(failRes.status).toBe(403);
    expect(failRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(await failRes.json()).toEqual({
      message: "This token's check is Market fails at $100. Checkify does not build buys on it.",
    });

    const unmeasured: MarketSnapshot = {
      ...bonk,
      roundTrips: null,
      token: { ...bonk.token!, mintAuthority: "MintAuth111111111111111111111111111111111111" },
    };
    const unmeasuredApp = createApp({ repo: () => memoryRepo(), now: () => NOW, fetch: fakeFetch, fetchSnapshot: async () => unmeasured });
    const unmeasuredRes = await post(unmeasuredApp, TAKER, 100);
    expect(unmeasuredRes.status).toBe(403);
    expect(unmeasuredRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(await unmeasuredRes.json()).toEqual({
      message: "This token's check is Caution at $100. Checkify does not build buys on it.",
    });
  });

  it("returns 422 base_asset for USDC and USDT on GET and POST /actions/check before upstream calls", async () => {
    const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
    const repo = memoryRepo();
    let snapshots = 0;
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetch: fakeFetch,
      fetchSnapshot: async () => {
        snapshots++;
        return recorded(BONK).snapshot;
      },
    });
    const getUsdc = await app.request(`/actions/check?mint=${USDC}&size=100`, {}, testEnv);
    expect(getUsdc.status).toBe(422);
    expect(getUsdc.headers.get("access-control-allow-origin")).toBe("*");
    expect(await getUsdc.json()).toEqual({
      error: "base_asset",
      message: "USDC is what Checkify prices exits in, so there is no exit to test. Check the token you want to buy instead.",
    });
    const postUsdt = await app.request(
      `/actions/check?mint=${USDT}&size=100`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: TAKER }) },
      testEnv,
    );
    expect(postUsdt.status).toBe(422);
    expect(postUsdt.headers.get("access-control-allow-origin")).toBe("*");
    expect(await postUsdt.json()).toEqual({
      error: "base_asset",
      message: "USDT is what Checkify prices exits in, so there is no exit to test. Check the token you want to buy instead.",
    });
    expect(snapshots).toBe(0);
    expect(repo.checks).toHaveLength(0);
  });
});
