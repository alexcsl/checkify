import { describe, expect, it } from "vitest";
import { decideConfidence, decideVerdict, defaultPolicy, score } from "../src/index.ts";
import type { MarketSnapshot, SignalId, Status } from "../src/types.ts";
import { healthyA, token, tradesFrom } from "./scenarios.ts";

const IDS: SignalId[] = [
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

const statuses = (overrides: Partial<Record<SignalId, Status>> = {}) =>
  IDS.map((id) => ({ id, status: overrides[id] ?? ("pass" as Status) }));

const deep = { trades: 400, spanMinutes: 240, wallets: 200 };
const shallow = { trades: 399, spanMinutes: 240, wallets: 200 };

describe("decideVerdict", () => {
  it("holds when every signal passes", () => expect(decideVerdict(statuses())).toBe("holds"));
  it("fails on any fail, even with gaps", () => {
    expect(decideVerdict(statuses({ turnover: "fail" }))).toBe("fails");
    expect(
      decideVerdict(statuses({ authorities: "fail", sample_sufficiency: "insufficient", exit_test: "insufficient", turnover: "insufficient" })),
    ).toBe("fails");
  });
  it("is insufficient when a gating signal is insufficient", () => {
    expect(decideVerdict(statuses({ sample_sufficiency: "insufficient" }))).toBe("insufficient");
    expect(decideVerdict(statuses({ liquidity_age: "insufficient" }))).toBe("insufficient");
    expect(decideVerdict(statuses({ exit_test: "insufficient" }))).toBe("insufficient");
  });
  it("is insufficient with 3 or more insufficient signals", () =>
    expect(
      decideVerdict(statuses({ turnover: "insufficient", authorities: "insufficient", holder_concentration: "insufficient" })),
    ).toBe("insufficient"));
  it("is caution with 1 or 2 non-gating insufficient signals", () => {
    expect(decideVerdict(statuses({ turnover: "insufficient" }))).toBe("caution");
    expect(decideVerdict(statuses({ turnover: "insufficient", authorities: "insufficient" }))).toBe("caution");
  });
  it("is caution on any caution", () => expect(decideVerdict(statuses({ pool_divergence: "caution" }))).toBe("caution"));
  it("shows a measured caution instead of insufficient when data is missing", () => {
    expect(decideVerdict(statuses({ exit_test: "caution", sample_sufficiency: "insufficient" }))).toBe("caution");
    expect(
      decideVerdict(statuses({ holder_concentration: "caution", turnover: "insufficient", authorities: "insufficient", size_uniformity: "insufficient" })),
    ).toBe("caution");
  });
});

describe("decideConfidence", () => {
  it("is high with no gaps and a sample at 2x every minimum", () =>
    expect(decideConfidence("holds", statuses(), deep, defaultPolicy)).toBe("high"));
  it("is medium when the sample is under 2x a minimum", () =>
    expect(decideConfidence("holds", statuses(), shallow, defaultPolicy)).toBe("medium"));
  it("is high on a saturated sample with 2x the wallet minimum despite a short span", () =>
    expect(decideConfidence("holds", statuses(), { trades: 300, spanMinutes: 18, wallets: 200, saturated: true }, defaultPolicy)).toBe("high"));
  it("is medium on the same short sample when it is not saturated", () =>
    expect(decideConfidence("holds", statuses(), { trades: 300, spanMinutes: 18, wallets: 200, saturated: false }, defaultPolicy)).toBe("medium"));
  it("is medium on a saturated sample under 2x the wallet minimum", () =>
    expect(decideConfidence("holds", statuses(), { trades: 300, spanMinutes: 18, wallets: 199, saturated: true }, defaultPolicy)).toBe("medium"));
  it("is medium with one insufficient signal", () =>
    expect(decideConfidence("caution", statuses({ turnover: "insufficient" }), deep, defaultPolicy)).toBe("medium"));
  it("is low with 2 insufficient signals", () =>
    expect(decideConfidence("caution", statuses({ turnover: "insufficient", authorities: "insufficient" }), deep, defaultPolicy)).toBe("low"));
  it("is low when a gating signal is missing behind a caution", () =>
    expect(decideConfidence("caution", statuses({ exit_test: "caution", sample_sufficiency: "insufficient" }), deep, defaultPolicy)).toBe("low"));
  it("is low when the verdict is insufficient", () =>
    expect(decideConfidence("insufficient", statuses({ exit_test: "insufficient" }), deep, defaultPolicy)).toBe("low"));
});

describe("context-only signals", () => {
  it("a context-only signal at fail level does not change a holds verdict", () => {
    const base = healthyA();
    const whales = tradesFrom(
      Array.from({ length: 5 }, (_, i) => ({ wallet: `whale${i}`, kind: "buy" as const, volumeUsd: 2_000_000 + i * 50_000 })),
    );
    const r = score({ ...base, trades: [...(base.trades ?? []), ...whales] }, 1000);
    const vc = r.signals.find((s) => s.id === "volume_concentration")!;
    expect(defaultPolicy.contextOnlySignals).toContain("volume_concentration");
    expect(vc.value).toBeGreaterThan(defaultPolicy.volumeConcentrationTop5Pct.fail);
    expect(vc.status).toBe("caution");
    expect(vc.reason).toContain("context");
    expect(r.verdict).toBe("holds");
    expect(r.confidence).toBe("high");
  });
});

describe("missing input never yields holds", () => {
  const cases: Array<[string, Partial<MarketSnapshot>]> = [
    ["no trades", { trades: null }],
    ["no trades or top traders", { trades: null, topTraders: null }],
    ["empty trades", { trades: [] }],
    ["no pools", { pools: [] }],
    ["no token info", { token: null }],
    ["no holders", { topHolders: null }],
    ["no holders and no token top 10", { topHolders: null, token: token({ top10HolderPct: null }) }],
    ["no round trips", { roundTrips: null }],
    ["unknown authorities", { token: token({ mintAuthority: "unknown", freezeAuthority: "unknown" }) }],
    ["no creation times", { token: token({ createdAt: null }), pools: healthyA().pools.map((p) => ({ ...p, createdAt: null })) }],
  ];
  for (const [name, overrides] of cases) {
    it(name, () => {
      const base = healthyA();
      expect(score(base, 1000).verdict).toBe("holds");
      expect(score({ ...base, ...overrides }, 1000).verdict).not.toBe("holds");
    });
  }
  it("everything missing is insufficient with low confidence", () => {
    const r = score(
      { mint: "x", fetchedAt: "2026-12-03T12:00:00.000Z", token: null, pools: [], trades: null, topTraders: null, topHolders: null, roundTrips: null },
      1000,
    );
    expect(r.verdict).toBe("insufficient");
    expect(r.confidence).toBe("low");
    expect(r.signals.every((s) => s.status === "insufficient" || s.id === "pool_divergence")).toBe(true);
  });
});
