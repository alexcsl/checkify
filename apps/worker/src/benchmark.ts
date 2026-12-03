import { evaluateSplit, splitOf } from "@checkify/bench/eval";
import type { EvalRecord } from "@checkify/bench/eval";
import type { Verdict } from "@checkify/core";
import type { CheckStats, LabelledCheck } from "./repo.ts";

export interface ConfusionMatrix {
  holds: { good: number; bad: number };
  caution: { good: number; bad: number };
  fails: { good: number; bad: number };
  insufficient: { good: number; bad: number };
}

export interface BenchmarkReport {
  cohorts: number;
  tokensSampled: number;
  labelled: number;
  from: string | null;
  to: string | null;
  visitorChecks: number;
  firstLabelsOn: string;
  heldOut: {
    confusion: ConfusionMatrix | null;
    falseHolds: number | null;
    upperBound95: number | null;
  };
}

const DAY_MS = 86_400_000;

export function buildBenchmark(rows: LabelledCheck[], stats: CheckStats, nowMs: number): BenchmarkReport {
  const records: EvalRecord[] = rows.map((r) => ({
    mint: r.mint,
    verdict: r.verdict as Verdict,
    label: r.label === "bad" ? "bad" : "ok",
  }));
  const heldOut = evaluateSplit(records.filter((r) => splitOf(r.mint) === "heldOut"));
  const has = heldOut.labelled > 0;
  const cell = (v: Verdict) => ({ good: heldOut.matrix[v].ok, bad: heldOut.matrix[v].bad });
  const first = stats.firstCheckAt ? Date.parse(stats.firstCheckAt) : nowMs;
  return {
    cohorts: stats.checkDays,
    tokensSampled: stats.tokensSampled,
    labelled: rows.length,
    from: stats.firstCheckAt?.slice(0, 10) ?? null,
    to: stats.lastCheckAt?.slice(0, 10) ?? null,
    visitorChecks: stats.visitorChecks,
    firstLabelsOn: new Date(first + DAY_MS).toISOString().slice(0, 10),
    heldOut: {
      confusion: has
        ? { holds: cell("holds"), caution: cell("caution"), fails: cell("fails"), insufficient: cell("insufficient") }
        : null,
      falseHolds: has ? heldOut.falseHolds : null,
      upperBound95: has ? heldOut.falseHoldsUpper95 : null,
    },
  };
}
