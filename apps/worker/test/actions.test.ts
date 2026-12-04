import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { ACTION_ICON, buyable, describeCheck } from "../src/actions.ts";
import type { CheckResponse } from "../src/check.ts";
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
    signals: [{ id: "x", status: verdict === "fails" ? "fail" : "pass", reason: "Top wallets made most of the volume." } as never],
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

  it("writes a plain-dollar exit line and the failing reason", () => {
    const d = describeCheck(base("fails"));
    expect(d.title).toBe("Checkify: BONK Fails");
    expect(d.description).toContain("returns $470 (-6.0%)");
    expect(d.description).toContain("Failed: Top wallets made most of the volume.");
    expect(d.description).toContain("does not offer a buy");
    expect(d.description).toContain("Powered by CoinGecko");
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

  it("builds from a recent buyable verdict at a larger size without re-running the check", async () => {
    const repo = memoryRepo();
    repo.checks.push({ id: 1, mint: BONK, verdict: "holds", sizeUsd: 500, createdAt: new Date(NOW - 60_000).toISOString() } as never);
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
});
