import { describe, expect, it } from "vitest";
import { safeExitSize } from "../src/index.ts";
import { roundTrips } from "./scenarios.ts";

describe("safeExitSize", () => {
  it("returns null without quotes", () => expect(safeExitSize(null, 5)).toBeNull());
  it("reports above the largest size when every quote is within the limit", () =>
    expect(safeExitSize(roundTrips(0.1, 0.2, 0.5, 1000), 5)).toEqual({ kind: "above", usd: 3000, maxLossPct: 5 }));
  it("reports below the smallest size when even half size is over the limit", () =>
    expect(safeExitSize(roundTrips(8, 12, 30, 1000), 5)).toEqual({ kind: "below", usd: 500, maxLossPct: 5 }));
  it("interpolates between the bracketing quotes", () => {
    const r = safeExitSize(roundTrips(1, 3, 11, 1000), 5);
    expect(r?.kind).toBe("estimate");
    expect(r?.usd).toBeCloseTo(1500, 5);
  });
});
