import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { HistoryResponse } from "../src/history.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;

function check(mint: string, hoursAgo: number, lossPct: number | null) {
  const roundTrips = lossPct === null ? null : [
    { multiplier: 1, inUsd: 500, outUsd: 500 * (1 - lossPct / 100), lossPct, buyRoute: [], sellRoute: [], quotedAt: "" },
  ];
  return {
    mint, sizeUsd: 500, verdict: "caution", confidence: "medium", engineVersion: "e", policyVersion: "p", snapshotHash: "h",
    resultJson: JSON.stringify({ roundTrips }), priceUsd: null, topPoolAddress: null, topPoolReserveUsd: null,
    createdAt: new Date(NOW - hoursAgo * HOUR).toISOString(),
  };
}

function setup() {
  const repo = memoryRepo();
  const app = createApp({ repo: () => repo, now: () => NOW, fetchSnapshot: async () => recorded(BONK).snapshot });
  const get = (path: string) => app.request(path, {}, testEnv);
  return { repo, get };
}

describe("GET /history", () => {
  it("rejects a malformed mint", async () => {
    const { get } = setup();
    expect((await get("/history?mint=nope")).status).toBe(400);
  });

  it("returns the last 7 days for one mint, oldest first", async () => {
    const { repo, get } = setup();
    await repo.insertCheck(check(BONK, 2, 3.25));
    await repo.insertCheck(check(BONK, 30, 1.5));
    await repo.insertCheck(check(BONK, 24 * 8, 9));
    await repo.insertCheck(check("So11111111111111111111111111111111111111112", 1, 4));
    await repo.insertCheck(check(BONK, 1, null));
    const res = await get(`/history?mint=${BONK}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as HistoryResponse;
    expect(body.points.map((p) => p.exitLossPct)).toEqual([1.5, 3.25, null]);
    expect(body.points[1]!.exitOutUsd).toBe(483.75);
    expect(res.headers.get("x-checkify-cache")).toBe("miss");
    expect((await get(`/history?mint=${BONK}`)).headers.get("x-checkify-cache")).toBe("hit");
  });
  it("does not write a response_cache row when a mint has no history points", async () => {
    const { repo, get } = setup();
    const first = await get(`/history?mint=${BONK}`);
    expect(first.status).toBe(200);
    expect(first.headers.get("x-checkify-cache")).toBe("miss");
    expect(((await first.json()) as HistoryResponse).points).toEqual([]);
    expect(repo.cache.size).toBe(0);
    const second = await get(`/history?mint=${BONK}`);
    expect(second.headers.get("x-checkify-cache")).toBe("miss");
    expect(repo.cache.size).toBe(0);
  });

  it("returns null exit numbers for a check whose 1x sell had no single route", async () => {
    const { repo, get } = setup();
    await repo.insertCheck({
      mint: BONK, sizeUsd: 500, verdict: "fails", confidence: "high", engineVersion: "e", policyVersion: "p", snapshotHash: "h",
      resultJson: JSON.stringify({
        roundTrips: [{ multiplier: 1, inUsd: 500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth", buyRoute: [], sellRoute: [], quotedAt: "" }],
      }),
      priceUsd: null, topPoolAddress: null, topPoolReserveUsd: null,
      createdAt: new Date(NOW - HOUR).toISOString(),
    });
    const body = (await (await get(`/history?mint=${BONK}`)).json()) as HistoryResponse;
    expect(body.points).toEqual([
      { checkedAt: new Date(NOW - HOUR).toISOString(), sizeUsd: 500, verdict: "fails", source: "check", exitLossPct: null, exitOutUsd: null },
    ]);
  });

  it("floors exitOutUsd to the cent when outUsd is below inUsd for checks and tracked quotes", async () => {
    const { repo, get } = setup();
    await repo.insertCheck({
      mint: BONK, sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p", snapshotHash: "h",
      resultJson: JSON.stringify({
        roundTrips: [{ multiplier: 1, inUsd: 500, outUsd: 499.996, lossPct: 0.0008, buyRoute: [], sellRoute: [], quotedAt: "" }],
      }),
      priceUsd: null, topPoolAddress: null, topPoolReserveUsd: null,
      createdAt: new Date(NOW - 2 * HOUR).toISOString(),
    });
    repo.exitQuotes.push({ mint: BONK, sizeUsd: 500, lossPct: 0.0008, outUsd: 499.996, createdAt: new Date(NOW - HOUR).toISOString() });
    const body = (await (await get(`/history?mint=${BONK}`)).json()) as HistoryResponse;
    expect(body.points.map((p) => p.exitOutUsd)).toEqual([499.99, 499.99]);
  });
});

describe("tracked exit quotes", () => {
  it("merges re-quotes into the history without a verdict", async () => {
    const { repo, get } = setup();
    await repo.insertCheck(check(BONK, 3, 2));
    repo.exitQuotes.push({ mint: BONK, sizeUsd: 500, lossPct: 2.5, outUsd: 487.5, createdAt: new Date(NOW - 2 * HOUR).toISOString() });
    const body = (await (await get(`/history?mint=${BONK}`)).json()) as HistoryResponse;
    expect(body.points.map((p) => [p.source, p.verdict, p.exitLossPct])).toEqual([["check", "caution", 2], ["quote", null, 2.5]]);
  });
});
