import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { CheckResponse } from "../src/check.ts";
import { toToolOutput } from "../src/mcp.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const headers = { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" };

async function rpc(app: ReturnType<typeof createApp>, body: unknown) {
  const res = await app.request("/mcp", { method: "POST", headers, body: JSON.stringify(body) }, testEnv);
  const raw = await res.text();
  const dataLine = raw.split("\n").find((l) => l.startsWith("data:"));
  return { status: res.status, json: JSON.parse(dataLine ? dataLine.slice(5) : raw) };
}

function appWith(snapshot = recorded(BONK).snapshot) {
  return createApp({ repo: () => memoryRepo(), now: () => NOW, fetchSnapshot: async () => snapshot });
}

describe("POST /mcp", () => {
  it("lists the check_token tool", async () => {
    const { status, json } = await rpc(appWith(), { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(status).toBe(200);
    expect(json.result.tools.map((t: { name: string }) => t.name)).toEqual(["check_token", "resolve_token"]);
    expect(json.result.tools[0].inputSchema.required).toEqual(["mint"]);
  });

  it("returns verdict, exit test, signals and attribution without raw trades", async () => {
    const { json } = await rpc(appWith(), {
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "check_token", arguments: { mint: BONK, sizeUsd: 500 } },
    });
    const out = json.result.structuredContent;
    expect(out.verdict).toMatch(/^(holds|caution|fails|insufficient)$/);
    expect(out.confidence).toMatch(/^(low|medium|high)$/);
    expect(out.exitTest.length).toBeGreaterThan(0);
    expect(Object.keys(out.exitTest[0]).sort()).toEqual(["inUsd", "lossPct", "multiplier", "outUsd"]);
    expect(out.signals.length).toBeGreaterThan(0);
    for (const s of out.signals) expect(typeof s.reason).toBe("string");
    expect(typeof out.asOf).toBe("string");
    expect(out.attribution).toContain("Powered by CoinGecko");
    expect(out.trades).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain("tx_from_address");
    expect(JSON.parse(json.result.content[0].text)).toEqual(out);
  });

  it("reports unknown mints as a tool error", async () => {
    const empty = { ...recorded(BONK).snapshot, pools: [] };
    const { json } = await rpc(appWith(empty), {
      jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "check_token", arguments: { mint: BONK } },
    });
    expect(json.result.isError).toBe(true);
  });

  it("rejects an invalid mint at the schema", async () => {
    const { json } = await rpc(appWith(), {
      jsonrpc: "2.0", id: 4, method: "tools/call",
      params: { name: "check_token", arguments: { mint: "nope" } },
    });
    expect(json.error ?? json.result.isError).toBeTruthy();
  });

  it("rounds float sizeUsd to an integer so check_token reuses the cache", async () => {
    let fetches = 0;
    const repo = memoryRepo();
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetchSnapshot: async () => {
        fetches++;
        return recorded(BONK).snapshot;
      },
    });
    const a = await rpc(app, {
      jsonrpc: "2.0", id: 10, method: "tools/call",
      params: { name: "check_token", arguments: { mint: BONK, sizeUsd: 500.4 } },
    });
    expect(a.json.result.structuredContent.sizeUsd).toBe(500);
    expect(fetches).toBe(1);
    const b = await rpc(app, {
      jsonrpc: "2.0", id: 11, method: "tools/call",
      params: { name: "check_token", arguments: { mint: BONK, sizeUsd: 500 } },
    });
    expect(b.json.result.structuredContent.sizeUsd).toBe(500);
    expect(fetches).toBe(1);
    const c = await rpc(app, {
      jsonrpc: "2.0", id: 12, method: "tools/call",
      params: { name: "check_token", arguments: { mint: BONK, sizeUsd: 499.6 } },
    });
    expect(c.json.result.structuredContent.sizeUsd).toBe(500);
    expect(fetches).toBe(1);
  });

  it("resolves a pump.fun link to a mint", async () => {
    const { json } = await rpc(appWith(), {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "resolve_token", arguments: { query: `https://pump.fun/coin/${BONK}` } },
    });
    expect(json.result.structuredContent).toMatchObject({ mint: BONK, via: "mint" });
  });
});

describe("toToolOutput", () => {
  it("keeps a missing sell route as null instead of a zero loss", () => {
    const r = {
      mint: BONK, token: null, sizeUsd: 500, verdict: "fails", confidence: "high", signals: [], sample: null,
      asOf: "", engineVersion: "e", policyVersion: "p",
      roundTrips: [
        { multiplier: 1, inUsd: 500, outUsd: 480.5, lossPct: 3.912, buyRoute: [], sellRoute: [], quotedAt: "" },
        { multiplier: 3, inUsd: 1500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth", buyRoute: [], sellRoute: [], quotedAt: "" },
      ],
    } as unknown as CheckResponse;
    expect(toToolOutput(r).exitTest).toEqual([
      { multiplier: 1, inUsd: 500, outUsd: 480.5, lossPct: 3.91 },
      { multiplier: 3, inUsd: 1500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth" },
    ]);
  });
});
