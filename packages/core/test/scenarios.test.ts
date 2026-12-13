import { describe, expect, it } from "vitest";
import { score } from "../src/index.ts";
import type { CheckResult, SignalId, Status } from "../src/types.ts";
import { adversarialScenarios, healthyA, healthyB, healthyScenarios } from "./scenarios.ts";

const SIGNAL_ORDER: SignalId[] = [
  "volume_concentration",
  "round_trip_wallets",
  "size_uniformity",
  "turnover",
  "pool_divergence",
  "holder_concentration",
  "authorities",
  "liquidity_age",
  "sample_sufficiency",
  "exit_test",
  "launch_bundle",
];

const statusOf = (r: CheckResult, id: SignalId): Status | undefined => r.signals.find((s) => s.id === id)?.status;
const summary = (r: CheckResult) => r.signals.map((s) => `${s.id}=${s.status}: ${s.reason}`).join("\n");

const expectedSignal: Record<string, [SignalId, Status]> = {
  "wash ring of 5 wallets": ["volume_concentration", "caution"],
  "round-trip farm across 40 wallets": ["round_trip_wallets", "fail"],
  "uniform-size bot": ["size_uniformity", "fail"],
  "spoofed pool price": ["pool_divergence", "fail"],
  "thin pool behind huge volume": ["turnover", "fail"],
  "Token-2022 transfer fee": ["authorities", "caution"],
  "freeze authority active": ["authorities", "fail"],
  "only 30 trades": ["sample_sufficiency", "insufficient"],
  "pool created 20 minutes ago": ["liquidity_age", "insufficient"],
  "one healthy pool plus one manipulated pool": ["volume_concentration", "caution"],
};

describe("HARD RULE: scenario verdicts", () => {
  for (const sc of healthyScenarios) {
    it(`${sc.name} holds`, () => {
      const r = score(sc.build(), sc.sizeUsd);
      expect(r.verdict, summary(r)).toBe("holds");
    });
  }
  for (const sc of adversarialScenarios) {
    it(`${sc.name} never holds`, () => {
      const r = score(sc.build(), sc.sizeUsd);
      expect(r.verdict, summary(r)).not.toBe("holds");
      const expected = expectedSignal[sc.name];
      expect(expected, `no expectation for ${sc.name}`).toBeDefined();
      if (expected) expect(statusOf(r, expected[0]), summary(r)).toBe(expected[1]);
    });
  }
  it("covers all 10 adversarial scenarios", () => expect(adversarialScenarios).toHaveLength(10));
  it("manipulated second pool also diverges in price", () => {
    const sc = adversarialScenarios.find((s) => s.name === "one healthy pool plus one manipulated pool")!;
    expect(statusOf(score(sc.build(), sc.sizeUsd), "pool_divergence")).toBe("caution");
  });
});

describe("result shape", () => {
  it("returns all 11 signals in a stable order with metadata", () => {
    const r = score(healthyA(), 1000);
    expect(r.signals.map((s) => s.id)).toEqual(SIGNAL_ORDER);
    expect(r.engineVersion).toBe("0.1.0");
    expect(r.policyVersion).toBe("2026-12-13");
    expect(r.asOf).toBe(healthyA().fetchedAt);
    expect(r.sample).toEqual({ trades: 500, spanMinutes: 360, wallets: 250, saturated: false });
    expect(r.confidence).toBe("high");
  });
  it("gives medium confidence to the thinner healthy baseline", () => expect(score(healthyB(), 2000).confidence).toBe("medium"));
  it("never uses the words safe or scam", () => {
    for (const sc of [...healthyScenarios, ...adversarialScenarios]) {
      for (const s of score(sc.build(), sc.sizeUsd).signals) {
        expect(`${s.reason} ${s.threshold}`).not.toMatch(/\b(safe|scam)\b/i);
        expect(s.reason).toMatch(/\.$/);
      }
    }
  });
});

describe("determinism", () => {
  it("gives deep-equal output for the same input", () => {
    for (const sc of [...healthyScenarios, ...adversarialScenarios]) {
      const input = sc.build();
      const copy = structuredClone(input);
      const a = score(input, sc.sizeUsd);
      const b = score(copy, sc.sizeUsd);
      expect(b).toEqual(a);
      expect(score(input, sc.sizeUsd)).toEqual(a);
      expect(input).toEqual(copy);
    }
  });
});
