import { afterEach, describe, expect, it, vi } from "vitest";
import { checkValue, lossTone, marketFacts, reasonLine, roundDownSig, sizeError, verdictNote } from "../src/format.ts";
import { withDeadline } from "../src/api.ts";

describe("sizeError", () => {
  it("accepts the API range", () => {
    expect(sizeError(10)).toBeNull();
    expect(sizeError(500)).toBeNull();
    expect(sizeError(100_000)).toBeNull();
  });

  it("rejects what the API rejects", () => {
    const message = "Enter a trade size between $10 and $100,000.";
    expect(sizeError(Number("1.2.3"))).toBe(message);
    expect(sizeError(5)).toBe(message);
    expect(sizeError(500_000)).toBe(message);
    expect(sizeError(Infinity)).toBe(message);
  });
});

describe("lossTone", () => {
  it("uses the exit test bands", () => {
    expect(lossTone(-0.4)).toBe("pass");
    expect(lossTone(3)).toBe("pass");
    expect(lossTone(5)).toBe("pass");
    expect(lossTone(5.1)).toBe("caution");
    expect(lossTone(8.1)).toBe("caution");
    expect(lossTone(15)).toBe("caution");
    expect(lossTone(15.1)).toBe("fail");
  });
});

describe("withDeadline", () => {
  afterEach(() => vi.useRealTimers());

  it("aborts with a timeout error after the deadline", () => {
    vi.useFakeTimers();
    const d = withDeadline(undefined, 25_000);
    vi.advanceTimersByTime(24_999);
    expect(d.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(d.signal.aborted).toBe(true);
    expect(d.error()?.kind).toBe("timeout");
    expect(d.error()?.message).toBe("No verdict yet.");
  });

  it("aborts with a cancelled error when the caller aborts", () => {
    vi.useFakeTimers();
    const parent = new AbortController();
    const d = withDeadline(parent.signal, 25_000);
    parent.abort();
    expect(d.signal.aborted).toBe(true);
    expect(d.error()?.kind).toBe("cancelled");
  });

  it("stays quiet once cleared", () => {
    vi.useFakeTimers();
    const d = withDeadline(undefined, 1_000);
    d.clear();
    vi.advanceTimersByTime(5_000);
    expect(d.signal.aborted).toBe(false);
    expect(d.error()).toBeNull();
  });
});

const trip = (multiplier: 0.5 | 1 | 3, inUsd: number, lossPct: number | null) => ({
  multiplier,
  inUsd,
  outUsd: lossPct === null ? null : inUsd * (1 - lossPct / 100),
  lossPct,
  buyRoute: [],
  sellRoute: [],
  quotedAt: "2026-12-13T00:00:00.000Z",
});

describe("roundDownSig", () => {
  it("floors to two significant figures", () => {
    expect(roundDownSig(1234)).toBe(1200);
    expect(roundDownSig(87.9)).toBe(87);
    expect(roundDownSig(0)).toBe(0);
  });
});

describe("verdictNote", () => {
  it("only speaks for holds and insufficient", () => {
    expect(verdictNote("holds", 500)).toBe("All checks passed at $500.");
    expect(verdictNote("insufficient", 500)).toBe("Too little data to judge. Treat it as unproven.");
    expect(verdictNote("fails", 500)).toBeNull();
  });
});

describe("reasonLine", () => {
  it("states the exit loss at the trade size", () => {
    const line = reasonLine(
      { id: "exit_test", status: "fail", value: 30.4, reason: "Buying then selling $500 loses 30.4% at 1x" },
      [trip(1, 500, 30.4), trip(3, 1500, 55.7)],
    );
    expect(line).toBe("Selling $500 straight back loses 30.4%");
  });

  it("names a missing sell route", () => {
    const line = reasonLine({ id: "exit_test", status: "caution", value: 1, reason: "no route" }, [trip(1, 500, 1), trip(3, 1500, null)]);
    expect(line).toBe("No single sell route for $1,500");
  });

  it("carries the limit from the engine reason", () => {
    const line = reasonLine({
      id: "turnover",
      status: "fail",
      value: 235,
      reason: "24h volume of $946,073 is 235x total pool reserves of $4,025 (limit 10x).",
    });
    expect(line).toBe("24h volume is 235x the pool (limit 10x)");
  });

  it("compares reserves with the required depth", () => {
    const line = reasonLine({
      id: "liquidity_age",
      status: "caution",
      value: 4025,
      reason: "Pools hold $4,025 in reserves against $50,000 required for a $500 trade, and liquidity is 19.4h old (minimum 24h).",
    });
    expect(line).toBe("Pool holds $4,025, needs $50,000");
  });

  it("marks checks without data", () => {
    expect(reasonLine({ id: "turnover", status: "insufficient", value: null, reason: "" })).toBe("Volume against liquidity: not enough data");
  });
});

describe("checkValue", () => {
  it("gives a short value for passing rows", () => {
    expect(checkValue({ id: "turnover", status: "pass", value: 0.9 })).toBe("0.9x the pool");
    expect(checkValue({ id: "exit_test", status: "pass", value: 0.01 })).toBe("-0.01% at your size");
    expect(checkValue({ id: "sample_sufficiency", status: "pass", value: 900 })).toBe("900 trades");
    expect(checkValue({ id: "turnover", status: "insufficient", value: 3 })).toBeNull();
  });
  it("prints the exit loss at the receipt's precision, from the quote", () => {
    expect(checkValue({ id: "exit_test", status: "pass", value: 0.2 }, [trip(1, 500, 0.16), trip(3, 1500, 0.4)])).toBe("-0.16% at your size");
    expect(checkValue({ id: "exit_test", status: "pass", value: 0.2 })).toBe("-0.20% at your size");
    expect(checkValue({ id: "exit_test", status: "caution", value: 3.5 }, [trip(1, 500, 3.46)])).toBe("-3.5% at your size");
  });
  it("never shows a 0% gap when there is nothing to compare", () => {
    expect(checkValue({ id: "pool_divergence", status: "pass", value: 0, reason: "Only one pool, nothing to compare." })).toBe("Single pool");
    expect(checkValue({ id: "pool_divergence", status: "pass", value: 0, reason: "No two pools are big and active enough to compare; each needs $1,000 and trades in the last 24h." })).toBe("No pair to compare");
    expect(checkValue({ id: "pool_divergence", status: "pass", value: 1.2, reason: "Pools agree within 1.2%." })).toBe("1.2% gap");
  });
});

describe("marketFacts", () => {
  it("reads market numbers from the check signals", () => {
    const facts = marketFacts(
      [
        { id: "liquidity_age", value: 4025, reason: "Pools hold $4,025 in reserves against $50,000 required for a $500 trade, and liquidity is 19.4h old (minimum 24h)." },
        { id: "turnover", value: 235, reason: "24h volume of $946,073 is 235x total pool reserves of $4,025 (limit 10x)." },
        { id: "holder_concentration", value: 19.2, reason: "Top 10 holders own 19.2% of supply" },
      ],
      { holderCount: 423, gtScore: 59 },
    );
    expect(facts).toEqual({ reserveUsd: 4025, volume24hUsd: 946073, top10Pct: 19.2, holders: 423, poolAge: "19 hours", gtScore: 59, rwa: null });
  });
});
