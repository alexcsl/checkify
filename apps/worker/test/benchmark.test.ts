import { describe, expect, it } from "vitest";
import { clopperPearsonUpper, splitOf } from "@checkify/bench/eval";
import { buildBenchmark } from "../src/benchmark.ts";
import { createApp } from "../src/app.ts";
import type { LabelledCheck } from "../src/repo.ts";
import { memoryRepo, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");

function mints(split: "train" | "heldOut", n: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n; i++) if (splitOf(`mint${i}`) === split) out.push(`mint${i}`);
  return out;
}

describe("buildBenchmark", () => {
  it("reports nulls and the next-day label date with no labels", () => {
    const report = buildBenchmark(
      [],
      { checkDays: 1, tokensSampled: 2, firstCheckAt: "2026-12-09T08:00:00.000Z", lastCheckAt: "2026-12-09T09:30:00.000Z", visitorChecks: 4 },
      NOW,
    );
    expect(report).toEqual({
      cohorts: 1,
      tokensSampled: 2,
      labelled: 0,
      from: "2026-12-09",
      to: "2026-12-09",
      visitorChecks: 4,
      firstLabelsOn: "2026-12-10",
      heldOut: { confusion: null, falseHolds: null, upperBound95: null },
    });
  });

  it("builds the held-out confusion matrix, false holds and the Clopper-Pearson bound", () => {
    const [h1, h2, h3, h4, h5] = mints("heldOut", 5);
    const [t1] = mints("train", 1);
    const rows: LabelledCheck[] = [
      { mint: h1!, verdict: "holds", label: "good" },
      { mint: h2!, verdict: "holds", label: "good" },
      { mint: h3!, verdict: "holds", label: "bad" },
      { mint: h4!, verdict: "fails", label: "bad" },
      { mint: h5!, verdict: "caution", label: "good" },
      { mint: t1!, verdict: "holds", label: "bad" },
    ];
    const report = buildBenchmark(
      rows,
      { checkDays: 3, tokensSampled: 6, firstCheckAt: "2026-12-08T00:00:00.000Z", lastCheckAt: "2026-12-10T00:00:00.000Z", visitorChecks: 0 },
      NOW,
    );
    expect(report.labelled).toBe(6);
    expect(report.cohorts).toBe(3);
    expect(report.firstLabelsOn).toBe("2026-12-09");
    expect(report.heldOut.confusion).toEqual({
      holds: { good: 2, bad: 1 },
      caution: { good: 1, bad: 0 },
      fails: { good: 0, bad: 1 },
      insufficient: { good: 0, bad: 0 },
    });
    expect(report.heldOut.falseHolds).toBe(1);
    expect(report.heldOut.upperBound95).toBeCloseTo(clopperPearsonUpper(1, 3)!, 10);
  });
});

describe("GET /benchmark", () => {
  it("serves the report from the repository with open CORS", async () => {
    const repo = memoryRepo();
    const [h] = mints("heldOut", 1);
    await repo.insertCheck({
      mint: h!, sizeUsd: 500, verdict: "holds", confidence: "high", engineVersion: "e", policyVersion: "p",
      snapshotHash: "x", resultJson: "{}", priceUsd: 1, topPoolAddress: "p", topPoolReserveUsd: 1,
      createdAt: "2026-12-08T10:00:00.000Z", source: "cohort",
    });
    await repo.insertLabel({
      checkId: 1, labelledAt: "2026-12-09T11:00:00.000Z", label: "good", drawdownPct: 1, liquidityChangePct: 0, detailsJson: "{}",
    });
    const app = createApp({ repo: () => repo, now: () => NOW });
    const res = await app.request("/benchmark", {}, testEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = await res.json<any>();
    expect(body.labelled).toBe(1);
    expect(body.heldOut.confusion.holds).toEqual({ good: 1, bad: 0 });
    expect(body.heldOut.falseHolds).toBe(0);
    expect(body.heldOut.upperBound95).toBeGreaterThan(0);
  });
});
