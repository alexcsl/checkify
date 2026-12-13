import { afterEach, describe, expect, it, vi } from "vitest";
import { lossTone, sizeError } from "../src/format.ts";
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
