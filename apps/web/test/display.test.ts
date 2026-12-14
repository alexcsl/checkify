import { describe, expect, it } from "vitest";
import type { BoardItem } from "../src/api.ts";
import { collapseClones } from "../src/components/BoardList.tsx";
import { compareCaveat, confidenceNote, parseSize, pctText, signedPct, sizeError, unshowable } from "../src/format.ts";
import { historyAction, resultHash } from "../src/route.ts";

describe("unshowable", () => {
  it("flags crude, sexual, slur and political names in the symbol or the name", () => {
    expect(unshowable({ symbol: "DTC", name: "Dump Trump Coin" })).toBe(true);
    expect(unshowable({ symbol: "KPORN", name: "Kitty Porn" })).toBe(true);
    expect(unshowable({ symbol: "chinga", name: "chinga chingaderita" })).toBe(true);
    expect(unshowable({ symbol: "MAGA", name: "Make Coins Great" })).toBe(true);
    expect(unshowable({ symbol: "BIDEN", name: null })).toBe(true);
    expect(unshowable({ symbol: "NSFW", name: "" })).toBe(true);
    expect(unshowable({ symbol: "SEXCOIN", name: null })).toBe(true);
    expect(unshowable({ symbol: "FCK", name: "Fuck This" })).toBe(true);
    expect(unshowable({ symbol: "SHIT", name: "Shitcoin" })).toBe(true);
    expect(unshowable({ symbol: "NAZI", name: null })).toBe(true);
    expect(unshowable({ symbol: "Ｐｏｒｎ", name: null })).toBe(true);
  });

  it("lets ordinary names through", () => {
    expect(unshowable({ symbol: "BONK", name: "Bonk" })).toBe(false);
    expect(unshowable({ symbol: "WIF", name: "dogwifhat" })).toBe(false);
    expect(unshowable({ symbol: "SPCXx", name: "SpaceX xStock" })).toBe(false);
    expect(unshowable({ symbol: "DUMP", name: "Dump" })).toBe(false);
    expect(unshowable({ symbol: "GRAPE", name: "Grape Protocol" })).toBe(false);
    expect(unshowable({ symbol: "ESSEX", name: "Essex Analytics" })).toBe(false);
    expect(unshowable({ symbol: "PEACOCK", name: "Cumulative Pass" })).toBe(false);
    expect(unshowable({ symbol: "MUSK", name: "Elon" })).toBe(false);
    expect(unshowable({ symbol: null, name: null })).toBe(false);
  });
});

describe("parseSize", () => {
  it("keeps plain amounts", () => {
    expect(parseSize("500")).toBe(500);
    expect(parseSize(" 1,000.50 ")).toBe(1000.5);
    expect(parseSize("$250")).toBe(250);
    expect(parseSize("100000")).toBe(100_000);
  });

  it("never turns a malformed amount into another number", () => {
    expect(parseSize("1e9")).toBeNaN();
    expect(parseSize("-50")).toBeNaN();
    expect(parseSize("1.2.3")).toBeNaN();
    expect(parseSize("")).toBeNaN();
    expect(parseSize("12,34")).toBeNaN();
  });

  it("feeds the inline size error for malformed, negative, zero and out-of-range input", () => {
    const message = "Enter a trade size between $10 and $100,000.";
    for (const typed of ["1e9", "-50", "1.2.3", "0", "100001"]) expect(sizeError(parseSize(typed))).toBe(message);
    expect(sizeError(parseSize("500"))).toBeNull();
  });
});

describe("percent format", () => {
  it("uses two decimals under 1% and one above, with the sign from signedPct", () => {
    expect(pctText(0.16)).toBe("0.16%");
    expect(pctText(0.004)).toBe("0.01%");
    expect(pctText(20.14)).toBe("20.1%");
    expect(pctText(0)).toBe("0.0%");
    expect(signedPct(-0.16)).toBe("-0.16%");
    expect(signedPct(3.25)).toBe("+3.3%");
    expect(signedPct(0)).toBe("0.0%");
  });
});

describe("confidenceNote", () => {
  const deep = { trades: 900, wallets: 400, spanMinutes: 600 };
  it("says nothing when confidence is high", () => {
    expect(confidenceNote("high", [], deep)).toBeNull();
  });

  it("names the reason the engine lowered confidence", () => {
    expect(confidenceNote("low", [], { trades: 120, wallets: 300, spanMinutes: 600 })).toBe("Low confidence, few trades.");
    expect(confidenceNote("medium", [], { trades: 900, wallets: 150, spanMinutes: 600 })).toBe("Medium confidence, few wallets.");
    expect(confidenceNote("medium", [], { trades: 900, wallets: 400, spanMinutes: 150 })).toBe("Medium confidence, a short trading window.");
    expect(confidenceNote("medium", [{ id: "turnover", status: "insufficient" }], deep)).toBe("Medium confidence, no data for volume against liquidity.");
    expect(
      confidenceNote("low", [{ id: "turnover", status: "insufficient" }, { id: "holder_concentration", status: "insufficient" }], deep),
    ).toBe("Low confidence, 2 checks had no data.");
    expect(confidenceNote("low", [{ id: "launch_bundle", status: "insufficient" }], deep)).toBe("Low confidence.");
  });
});

describe("compareCaveat", () => {
  it("reads as a sentence for each verdict", () => {
    expect(compareCaveat({ name: "BONK", verdict: "holds" }, { name: "DTC", verdict: "fails" })).toBe(", and DTC fails the market checks");
    expect(compareCaveat({ name: "BONK", verdict: "holds" }, { name: "WIF", verdict: "caution" })).toBe(", but WIF is a caution");
    expect(compareCaveat({ name: "BONK", verdict: "holds" }, { name: "WIF", verdict: "insufficient" })).toBe(", but WIF is not verified");
    expect(compareCaveat({ name: "X", verdict: "caution" }, { name: "BONK", verdict: "holds" })).toBe(", but X is a caution");
    expect(compareCaveat({ name: "BONK", verdict: "holds" }, { name: "WIF", verdict: "holds" })).toBe("");
  });
});

describe("historyAction", () => {
  const a = resultHash("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", 10);
  const b = resultHash("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", 100000);
  it("adds an entry for a new result the user asked for", () => {
    expect(a).toBe("#/?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&size=10");
    expect(historyAction(a, b, true)).toBe("push");
    expect(historyAction("#/", a, true)).toBe("push");
  });

  it("only tidies the URL for deep links and Back, and skips a re-check", () => {
    expect(historyAction("#/?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", a, false)).toBe("replace");
    expect(historyAction(a, a, true)).toBe("none");
  });
});

describe("collapseClones", () => {
  const item = (mint: string, symbol: string, checkedAt: string) => ({ mint, symbol, checkedAt }) as BoardItem;
  it("groups canonically equal symbols", () => {
    const entries = collapseClones([item("m1", "Caf\u00e9", "2026-12-13T00:00:00Z"), item("m2", "CAFE\u0301", "2026-12-13T01:00:00Z")]);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.clones).toBe(1);
    expect(entries[0]!.item.mint).toBe("m2");
  });
});
