import { describe, expect, it } from "vitest";
import type { MarketSnapshot, RoundTripSet } from "@checkify/core";
import { createApp } from "../src/app.ts";
import { GLOBAL_QUOTE_LIMIT_PER_MINUTE, QUOTE_LIMIT_PER_MINUTE } from "../src/check.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");

function setup() {
  const repo = memoryRepo();
  const base = recorded(BONK).snapshot;
  const snapshotCalls: { size: number; preTrips: boolean }[] = [];
  const tripCalls: number[] = [];
  const clock = { now: NOW };
  const tripsFor = (size: number): RoundTripSet => ({
    roundTrips: (base.roundTrips ?? []).map((t) => ({ ...t, inUsd: size * t.multiplier, outUsd: size * t.multiplier * 0.99 })),
    ammKeys: [],
  });
  const app = createApp({
    repo: () => repo,
    now: () => clock.now,
    fetchSnapshot: async (_mint, size, _deps, pre): Promise<MarketSnapshot> => {
      snapshotCalls.push({ size, preTrips: Boolean(pre?.trips) });
      return { ...base, roundTrips: pre?.trips?.roundTrips ?? tripsFor(size).roundTrips };
    },
    fetchRoundTrips: async (_mint, size) => {
      tripCalls.push(size);
      return tripsFor(size);
    },
  });
  const get = (path: string, ip = "1.1.1.1") => app.request(path, { headers: { "cf-connecting-ip": ip } }, testEnv);
  return { repo, get, snapshotCalls, tripCalls, clock };
}

describe("GET /quote", () => {
  it("returns only the round trips, cached for the next call", async () => {
    const { get, tripCalls, snapshotCalls } = setup();
    const res = await get(`/quote?mint=${BONK}&size=500`);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = (await res.json()) as { roundTrips: { multiplier: number; outUsd: number }[]; sizeUsd: number };
    expect(body.sizeUsd).toBe(500);
    expect(body.roundTrips.find((t) => t.multiplier === 1)?.outUsd).toBeCloseTo(495);
    expect((await get(`/quote?mint=${BONK}&size=500`)).headers.get("x-checkify-cache")).toBe("hit");
    expect(tripCalls).toEqual([500]);
    expect(snapshotCalls).toHaveLength(0);
  });

  it("validates input and rate limits per client", async () => {
    const { get } = setup();
    expect((await get("/quote?mint=nope")).status).toBe(400);
    expect((await get(`/quote?mint=${BONK}&size=5`)).status).toBe(400);
    let last = 0;
    for (let i = 0; i <= QUOTE_LIMIT_PER_MINUTE; i++) last = (await get(`/quote?mint=${BONK}&size=${100 + i}`)).status;
    expect(last).toBe(429);
    expect((await get(`/quote?mint=${BONK}&size=100`)).status).toBe(200);
    expect((await get(`/quote?mint=${BONK}&size=999`, "2.2.2.2")).status).toBe(200);
  });

  it("caps uncached quotes across all clients", async () => {
    const { get } = setup();
    let last = 0;
    for (let i = 0; i <= GLOBAL_QUOTE_LIMIT_PER_MINUTE; i++) last = (await get(`/quote?mint=${BONK}&size=${100 + i}`, `10.0.${i >> 8}.${i & 255}`)).status;
    expect(last).toBe(429);
  });
});

describe("check caches", () => {
  it("reuses the quote's round trips in the full check", async () => {
    const { get, tripCalls, snapshotCalls } = setup();
    await get(`/quote?mint=${BONK}&size=500`);
    expect((await get(`/check?mint=${BONK}&size=500`)).status).toBe(200);
    expect(tripCalls).toEqual([500]);
    expect(snapshotCalls).toEqual([{ size: 500, preTrips: true }]);
  });

  it("re-quotes only Jupiter when the size changes within a minute", async () => {
    const { get, tripCalls, snapshotCalls, clock } = setup();
    await get(`/check?mint=${BONK}&size=500`);
    const res = await get(`/check?mint=${BONK}&size=1000`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sizeUsd: number; roundTrips: { multiplier: number; inUsd: number }[] };
    expect(body.sizeUsd).toBe(1000);
    expect(body.roundTrips.find((t) => t.multiplier === 1)?.inUsd).toBe(1000);
    expect(snapshotCalls).toHaveLength(1);
    expect(tripCalls).toEqual([500, 1000]);

    clock.now += 61_000;
    await get(`/check?mint=${BONK}&size=2000`);
    expect(snapshotCalls).toHaveLength(2);
  });

  it("does not cache snapshots whose mint authorities could not be read from RPC", async () => {
    const repo = memoryRepo();
    const base = recorded(BONK).snapshot;
    let calls = 0;
    const app = createApp({
      repo: () => repo,
      now: () => NOW,
      fetchSnapshot: async (): Promise<MarketSnapshot> => {
        calls++;
        return calls === 1 && base.token
          ? { ...base, token: { ...base.token, mintAuthority: "unknown", freezeAuthority: "unknown" } }
          : base;
      },
      fetchRoundTrips: async () => ({ roundTrips: base.roundTrips, ammKeys: [] }),
    });
    const first = await app.request(`/check?mint=${BONK}&size=500`, { headers: { "cf-connecting-ip": "1.1.1.1" } }, testEnv);
    expect(first.headers.get("x-checkify-cache")).toBe("miss");
    const second = await app.request(`/check?mint=${BONK}&size=500`, { headers: { "cf-connecting-ip": "1.1.1.1" } }, testEnv);
    expect(second.headers.get("x-checkify-cache")).toBe("miss");
    const third = await app.request(`/check?mint=${BONK}&size=500`, { headers: { "cf-connecting-ip": "1.1.1.1" } }, testEnv);
    expect(third.headers.get("x-checkify-cache")).toBe("hit");
    expect(calls).toBe(2);
  });
});
