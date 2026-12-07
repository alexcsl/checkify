import { describe, expect, it } from "vitest";
import { clopperPearsonUpper, splitOf } from "@checkify/bench/eval";
import { defaultPolicy } from "@checkify/core";
import { buildBenchmark, decidedByExitCost } from "../src/benchmark.ts";
import { createApp } from "../src/app.ts";
import type { BenchmarkRow } from "../src/repo.ts";
import { memoryRepo, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;
const STATS = { checkDays: 3, tokensSampled: 6, firstCheckAt: "2026-12-08T00:00:00.000Z", lastCheckAt: "2026-12-10T00:00:00.000Z", visitorChecks: 0 };
const PASS = "exit_test:pass,liquidity_age:pass";
const EXIT_FAIL = "exit_test:fail,liquidity_age:pass";
const OTHER_FAIL = "exit_test:pass,liquidity_age:fail";
const details = (...reasons: string[]) => JSON.stringify({ roundTripLossPct: 1, reasons });

function mints(split: "train" | "heldOut", n: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n; i++) if (splitOf(`mint${i}`) === split) out.push(`mint${i}`);
  return out;
}

function row(mint: string, verdict: string, label: "good" | "bad", over: Partial<BenchmarkRow> = {}): BenchmarkRow {
  return { mint, verdict, label, policyVersion: "v1", statuses: PASS, detailsJson: details(), ...over };
}

describe("decidedByExitCost", () => {
  it("is true when the exit test sits at the worst deciding status", () => {
    expect(decidedByExitCost(EXIT_FAIL)).toBe(true);
    expect(decidedByExitCost("exit_test:fail,liquidity_age:fail")).toBe(true);
    expect(decidedByExitCost(OTHER_FAIL)).toBe(false);
    expect(decidedByExitCost("exit_test:caution,liquidity_age:pass")).toBe(true);
    expect(decidedByExitCost(PASS)).toBe(false);
    expect(decidedByExitCost(null)).toBe(false);
  });

  it("ignores context-only signals when finding the worst status", () => {
    const context = defaultPolicy.contextOnlySignals[0]!;
    expect(decidedByExitCost(`exit_test:caution,${context}:fail`)).toBe(true);
  });
});

describe("buildBenchmark", () => {
  it("reports nulls and the next-day label date with no labels", () => {
    const report = buildBenchmark(
      [],
      { checkDays: 1, tokensSampled: 2, firstCheckAt: "2026-12-09T08:00:00.000Z", lastCheckAt: "2026-12-09T09:30:00.000Z", visitorChecks: 4 },
      NOW,
      { expiredUnlabelled: 3, policyVersion: "v2" },
    );
    expect(report).toMatchObject({
      days: 1, cohorts: 1, tokensSampled: 2, labelled: 0, expiredUnlabelled: 3, from: "2026-12-09", to: "2026-12-09",
      visitorChecks: 4, firstLabelsOn: "2026-12-10", currentPolicyVersion: "v2", policyVersions: [],
    });
    expect(report.allVersions).toMatchObject({ labelled: 0, baseRate: null, confusion: null, decidedBy: null, falseHolds: null, upperBound95: null });
    expect(report.heldOut).toEqual(report.allVersions);
  });

  it("builds the held-out matrix, base rate, false holds and the Clopper-Pearson bound", () => {
    const [h1, h2, h3, h4, h5] = mints("heldOut", 5);
    const [t1] = mints("train", 1);
    const report = buildBenchmark(
      [
        row(h1!, "holds", "good"),
        row(h2!, "holds", "good"),
        row(h3!, "holds", "bad", { detailsJson: details("drawdown 60.0% > 50%") }),
        row(h4!, "fails", "bad", { statuses: EXIT_FAIL, detailsJson: details("round-trip loss 20.0% > 15%") }),
        row(h5!, "caution", "good"),
        row(t1!, "holds", "bad"),
      ],
      STATS,
      NOW,
      { policyVersion: "v1" },
    );
    expect(report.labelled).toBe(6);
    expect(report.firstLabelsOn).toBe("2026-12-09");
    const all = report.allVersions;
    expect(all.labelled).toBe(5);
    expect(all.bad).toBe(2);
    expect(all.baseRate).toBeCloseTo(0.4, 10);
    expect(all.confusion).toEqual({
      holds: { good: 2, bad: 1 },
      caution: { good: 1, bad: 0 },
      fails: { good: 0, bad: 1 },
      insufficient: { good: 0, bad: 0 },
    });
    expect(all.holdsLabelled).toBe(3);
    expect(all.falseHolds).toBe(1);
    expect(all.upperBound95).toBeCloseTo(clopperPearsonUpper(1, 3)!, 10);
  });

  it("returns null false holds when no held-out hold has a label", () => {
    const [h1] = mints("heldOut", 1);
    const report = buildBenchmark([row(h1!, "fails", "bad", { statuses: EXIT_FAIL })], STATS, NOW);
    expect(report.allVersions.holdsLabelled).toBe(0);
    expect(report.allVersions.falseHolds).toBeNull();
    expect(report.allVersions.upperBound95).toBeNull();
    expect(report.allVersions.baseRate).toBe(1);
  });

  it("splits each verdict by exit cost versus other signals and counts the bad rules", () => {
    const [h1, h2, h3, h4] = mints("heldOut", 4);
    const report = buildBenchmark(
      [
        row(h1!, "fails", "bad", { statuses: EXIT_FAIL, detailsJson: details("round-trip loss 40.0% > 15%", "drawdown 70.0% > 50%") }),
        row(h2!, "fails", "bad", { statuses: OTHER_FAIL, detailsJson: details("liquidity -90.0% < -70%") }),
        row(h3!, "fails", "good", { statuses: OTHER_FAIL }),
        row(h4!, "caution", "bad", { statuses: "exit_test:pass,liquidity_age:caution", detailsJson: details("dead token: no buy route and pool drained or gone") }),
      ],
      STATS,
      NOW,
    );
    const d = report.allVersions.decidedBy!;
    expect(d.fails).toEqual({ exitCost: { good: 0, bad: 1 }, otherSignals: { good: 1, bad: 1 } });
    expect(d.caution).toEqual({ exitCost: { good: 0, bad: 0 }, otherSignals: { good: 0, bad: 1 } });
    expect(report.allVersions.badRules).toEqual({
      drawdown: { fired: 1, only: 0 },
      roundTrip: { fired: 1, only: 0 },
      liquidity: { fired: 1, only: 1 },
      deadToken: { fired: 1, only: 1 },
    });
  });

  it("rescores outcomes without the round-trip rule so exit-cost verdicts are not graded by their own measure", () => {
    const [h1, h2, h3, h4] = mints("heldOut", 4);
    const report = buildBenchmark(
      [
        row(h1!, "fails", "bad", { statuses: EXIT_FAIL, detailsJson: details("round-trip loss 40.0% > 15%") }),
        row(h2!, "fails", "bad", { statuses: EXIT_FAIL, detailsJson: details("round-trip loss 40.0% > 15%", "liquidity -90.0% < -70%") }),
        row(h3!, "holds", "good"),
        row(h4!, "insufficient", "bad", { detailsJson: details("drawdown 60.0% > 50%") }),
      ],
      STATS,
      NOW,
    );
    expect(report.allVersions.withoutRoundTrip).toEqual({
      bad: 2,
      baseRate: 0.5,
      confusion: {
        holds: { good: 1, bad: 0 },
        caution: { good: 0, bad: 0 },
        fails: { good: 1, bad: 1 },
        insufficient: { good: 0, bad: 1 },
      },
    });
  });

  it("reports the current policy separately from all versions", () => {
    const [h1, h2, h3] = mints("heldOut", 3);
    const [t1] = mints("train", 1);
    const report = buildBenchmark(
      [
        row(h1!, "fails", "bad", { policyVersion: "old" }),
        row(h2!, "holds", "good", { policyVersion: "old" }),
        row(h3!, "holds", "good", { policyVersion: "new" }),
        row(t1!, "holds", "good", { policyVersion: "new" }),
      ],
      STATS,
      NOW,
      { policyVersion: "new" },
    );
    expect(report.current).toMatchObject({ policyVersion: "new", labelled: 1, bad: 0, baseRate: 0, falseHolds: 0 });
    expect(report.allVersions).toMatchObject({ policyVersion: null, labelled: 3, bad: 1 });
    expect(report.policyVersions).toEqual([
      { version: "old", labelled: 2, heldOutLabelled: 2, heldOutBad: 1 },
      { version: "new", labelled: 2, heldOutLabelled: 1, heldOutBad: 0 },
    ]);
  });

  it("defaults the current policy to the core policy version", () => {
    expect(buildBenchmark([], STATS, NOW).currentPolicyVersion).toBe(defaultPolicy.version);
  });
});

describe("GET /benchmark", () => {
  it("serves the report from the repository with open CORS", async () => {
    const repo = memoryRepo();
    const [h, gone] = mints("heldOut", 2);
    const base = {
      sizeUsd: 500, confidence: "high", engineVersion: "e", policyVersion: defaultPolicy.version, snapshotHash: "x",
      priceUsd: 1, topPoolAddress: "p", topPoolReserveUsd: 1, source: "cohort" as const,
    };
    await repo.insertCheck({
      ...base, mint: h!, verdict: "fails", createdAt: "2026-12-08T10:00:00.000Z",
      resultJson: JSON.stringify({ signals: [{ id: "exit_test", status: "fail" }, { id: "liquidity_age", status: "pass" }] }),
    });
    await repo.insertCheck({ ...base, mint: gone!, verdict: "holds", resultJson: "{}", createdAt: new Date(NOW - 50 * HOUR).toISOString() });
    await repo.insertCheck({ ...base, mint: "fresh", verdict: "holds", resultJson: "{}", createdAt: new Date(NOW - 10 * HOUR).toISOString() });
    await repo.insertLabel({
      checkId: 1, labelledAt: "2026-12-09T11:00:00.000Z", label: "bad", drawdownPct: 1, liquidityChangePct: 0,
      detailsJson: details("round-trip loss 30.0% > 15%"),
    });
    const app = createApp({ repo: () => repo, now: () => NOW });
    const res = await app.request("/benchmark", {}, testEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = await res.json<any>();
    expect(body.labelled).toBe(1);
    expect(body.expiredUnlabelled).toBe(1);
    expect(body.currentPolicyVersion).toBe(defaultPolicy.version);
    expect(body.current.labelled).toBe(1);
    expect(body.allVersions.decidedBy.fails.exitCost).toEqual({ good: 0, bad: 1 });
    expect(body.allVersions.badRules.roundTrip).toEqual({ fired: 1, only: 1 });
    expect(body.heldOut.falseHolds).toBeNull();
  });

  it("caches GET /benchmark in response_cache for 5 minutes and sends Cache-Control public, max-age=300", async () => {
    const repo = memoryRepo();
    let listCalls = 0;
    const origList = repo.listBenchmarkRows.bind(repo);
    repo.listBenchmarkRows = async () => {
      listCalls++;
      return origList();
    };
    let clock = NOW;
    const app = createApp({ repo: () => repo, now: () => clock });

    const first = await app.request("/benchmark", {}, testEnv);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("public, max-age=300");
    expect(first.headers.get("x-checkify-cache")).toBe("miss");
    expect(listCalls).toBe(1);
    const firstBody = await first.json();

    clock += 4 * 60_000 + 59_000;
    const second = await app.request("/benchmark", {}, testEnv);
    expect(second.status).toBe(200);
    expect(second.headers.get("cache-control")).toBe("public, max-age=300");
    expect(second.headers.get("x-checkify-cache")).toBe("hit");
    expect(listCalls).toBe(1);
    expect(await second.json()).toEqual(firstBody);

    clock += 2_000;
    const third = await app.request("/benchmark", {}, testEnv);
    expect(third.status).toBe(200);
    expect(third.headers.get("x-checkify-cache")).toBe("miss");
    expect(listCalls).toBe(2);
  });
});
