import { describe, expect, it } from "vitest";
import { clopperPearsonUpper, evaluate, evaluateSplit, renderMarkdown, splitOf, type EvalRecord } from "../src/eval.ts";

describe("clopperPearsonUpper", () => {
  it("matches the closed form at zero successes", () => {
    expect(clopperPearsonUpper(0, 10)).toBeCloseTo(1 - Math.pow(0.05, 0.1), 10);
    expect(clopperPearsonUpper(0, 59)).toBeCloseTo(0.0495, 3);
  });

  it("matches known exact bounds", () => {
    expect(clopperPearsonUpper(1, 10)).toBeCloseTo(0.3942, 3);
    expect(clopperPearsonUpper(5, 20)).toBeCloseTo(0.4558, 3);
  });

  it("handles empty and full samples", () => {
    expect(clopperPearsonUpper(0, 0)).toBeNull();
    expect(clopperPearsonUpper(4, 4)).toBe(1);
  });
});

describe("splitOf", () => {
  it("is deterministic and uses both halves", () => {
    expect(splitOf("abc")).toBe(splitOf("abc"));
    const halves = new Set(Array.from({ length: 40 }, (_, i) => splitOf(`mint${i}`)));
    expect(halves.size).toBe(2);
  });
});

describe("evaluateSplit", () => {
  const records: EvalRecord[] = [
    { mint: "a", verdict: "holds", label: "ok" },
    { mint: "b", verdict: "holds", label: "bad" },
    { mint: "c", verdict: "holds", label: "unknown" },
    { mint: "d", verdict: "fails", label: "bad" },
    { mint: "e", verdict: "caution", label: null },
    { mint: "f", verdict: "insufficient", label: "ok" },
  ];

  it("builds the confusion matrix and false-holds", () => {
    const s = evaluateSplit(records);
    expect(s.entries).toBe(6);
    expect(s.matrix.holds).toEqual({ bad: 1, ok: 1, unknown: 1 });
    expect(s.matrix.fails.bad).toBe(1);
    expect(s.labelled).toBe(4);
    expect(s.holdsKnown).toBe(2);
    expect(s.falseHolds).toBe(1);
    expect(s.falseHoldsRate).toBe(0.5);
    expect(s.verdictShare.holds).toBeCloseTo(0.5);
    expect(s.falseHoldsUpper95).toBeGreaterThan(0.5);
  });

  it("handles zero labelled entries", () => {
    const s = evaluateSplit([{ mint: "a", verdict: "holds", label: null }]);
    expect(s.labelled).toBe(0);
    expect(s.falseHoldsRate).toBeNull();
    expect(s.falseHoldsUpper95).toBeNull();
  });

  it("handles no entries", () => {
    const s = evaluateSplit([]);
    expect(s.entries).toBe(0);
    expect(s.verdictShare.holds).toBeNull();
  });
});

describe("evaluate", () => {
  it("partitions every record into exactly one split and renders", () => {
    const records: EvalRecord[] = Array.from({ length: 30 }, (_, i) => ({
      mint: `m${i}`,
      verdict: i % 3 === 0 ? "holds" : "caution",
      label: i % 2 ? "ok" : null,
    }));
    const r = evaluate(records);
    expect(r.train.entries + r.heldOut.entries).toBe(30);
    const md = renderMarkdown(r, { generatedAt: "2026-12-03T00:00:00Z", cohorts: 1 });
    expect(md).toContain("Held-out");
    expect(md).not.toMatch(/\u2014/);
  });
});
