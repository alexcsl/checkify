import { describe, expect, it } from "vitest";
import { classifyOutcome, DEAD_TOKEN_REASON, ohlcvQuery, rulesOf } from "../src/label.ts";

const measures = { maxDrawdownPct: 10, roundTripLossPct: 2, liquidityChangePct: -5 };

describe("classifyOutcome", () => {
  it("labels ok only when every measure is present and none trips", () => {
    expect(classifyOutcome(measures).label).toBe("ok");
    expect(classifyOutcome({ ...measures, roundTripLossPct: null }).label).toBe("unknown");
  });

  it("labels a token with no buy route and a removed pool as bad", () => {
    const out = classifyOutcome({
      maxDrawdownPct: null, roundTripLossPct: null, liquidityChangePct: null, buyRoute: false, poolGone: true,
    });
    expect(out).toEqual({ label: "bad", reasons: [DEAD_TOKEN_REASON] });
  });

  it("adds the dead-token reason when there is no buy route and liquidity collapsed", () => {
    const out = classifyOutcome({ ...measures, roundTripLossPct: null, liquidityChangePct: -95, buyRoute: false });
    expect(out.label).toBe("bad");
    expect(rulesOf(out.reasons)).toEqual(["liquidity", "deadToken"]);
  });

  it("keeps a missing buy route alone as unknown", () => {
    expect(classifyOutcome({ ...measures, roundTripLossPct: null, buyRoute: false }).label).toBe("unknown");
    expect(classifyOutcome({ ...measures, roundTripLossPct: null, buyRoute: null, poolGone: true }).label).toBe("unknown");
  });
});

describe("rulesOf", () => {
  it("maps stored reasons to the rules that fired", () => {
    const { reasons } = classifyOutcome({ maxDrawdownPct: 80, roundTripLossPct: 30, liquidityChangePct: -10 });
    expect(rulesOf(reasons)).toEqual(["drawdown", "roundTrip"]);
    expect(rulesOf(["drawdown missing", "liquidity missing"])).toEqual([]);
    expect(rulesOf(undefined)).toEqual([]);
  });
});

describe("ohlcvQuery", () => {
  it("pads empty hours and ends one hour after the window", () => {
    const q = new URLSearchParams(ohlcvQuery(1_000_000, "MINT"));
    expect(q.get("include_empty_intervals")).toBe("true");
    expect(q.get("before_timestamp")).toBe(String(1_000_000 + 3600));
    expect(q.get("token")).toBe("MINT");
  });
});
