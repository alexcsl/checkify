import { describe, expect, it } from "vitest";
import { TRACK_CALLS_PER_MINT, TRACK_TOTAL_BUDGET, runTracking } from "../src/track.ts";
import { memoryRepo } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const mintOf = (n: number) => `Mint${String(n).padStart(4, "1")}`.padEnd(44, "1");

function cohort(repo: ReturnType<typeof memoryRepo>, count: number) {
  for (let i = 0; i < count; i++) {
    void repo.insertCheck({
      mint: mintOf(i + 1), sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p", snapshotHash: "h",
      resultJson: "{}", priceUsd: null, topPoolAddress: null, topPoolReserveUsd: null, source: "cohort",
      createdAt: new Date(NOW - 3_600_000).toISOString(),
    });
  }
}

const jupiter: typeof fetch = async (input) => {
  const url = String(input);
  const amount = Number(new URL(url).searchParams.get("amount"));
  return new Response(JSON.stringify({ outAmount: String(Math.round(amount * 0.98)) }), { status: 200 });
};

describe("runTracking", () => {
  it("re-quotes as many board tokens as the budget allows and records them", async () => {
    const repo = memoryRepo();
    cohort(repo, 30);
    const run = await runTracking({ env: {}, repo, fetch: jupiter, now: () => NOW });
    const expected = Math.floor((TRACK_TOTAL_BUDGET - 2) / TRACK_CALLS_PER_MINT);
    expect(run.quoted).toBe(expected);
    expect(run.recorded).toBe(expected);
    expect(repo.exitQuotes).toHaveLength(expected);
    expect(run.subrequests).toBeLessThanOrEqual(TRACK_TOTAL_BUDGET);
  });

  it("rotates to different tokens in the next slot", async () => {
    const repo = memoryRepo();
    cohort(repo, 30);
    await runTracking({ env: {}, repo, fetch: jupiter, now: () => NOW });
    const first = new Set(repo.exitQuotes.map((q) => q.mint));
    await runTracking({ env: {}, repo, fetch: jupiter, now: () => NOW + 15 * 60_000 });
    const second = repo.exitQuotes.slice(first.size).map((q) => q.mint);
    expect(second.some((m) => !first.has(m))).toBe(true);
  });

  it("writes the alert quotes it was handed in the same batch", async () => {
    const repo = memoryRepo();
    const carried = [{ mint: mintOf(99), sizeUsd: 250, lossPct: 1, outUsd: 247.5, createdAt: new Date(NOW).toISOString() }];
    const run = await runTracking({ env: {}, repo, fetch: jupiter, now: () => NOW }, 0, carried);
    expect(run.recorded).toBe(1);
    expect(repo.exitQuotes).toEqual(carried);
  });

  it("skips when the alerts run used the budget", async () => {
    const repo = memoryRepo();
    cohort(repo, 5);
    const run = await runTracking({ env: {}, repo, fetch: jupiter, now: () => NOW }, TRACK_TOTAL_BUDGET);
    expect(run.quoted).toBe(0);
  });
});
