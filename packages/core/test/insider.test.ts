import { describe, expect, it } from "vitest";
import { defaultPolicy, score } from "../src/index.ts";
import { HONEYPOT_REASON } from "../src/signals.ts";
import type { MarketSnapshot, Signal, Trade } from "../src/types.ts";
import { healthyA, isoAgo, NOW, pool, roundTrips, token } from "./scenarios.ts";

const LAUNCH_MIN_AGO = 120;
const at = (minutesAfterLaunch: number, secondOffset = 0): string =>
  new Date(Date.parse(isoAgo(LAUNCH_MIN_AGO - minutesAfterLaunch)) + secondOffset * 1000).toISOString();

const buy = (wallet: string, volumeUsd: number, blockTime: string): Trade => ({
  pool: "PoolA", wallet, kind: "buy", volumeUsd, blockTime, anomalous: false,
});

const organic = (n: number, fromMinute: number): Trade[] =>
  Array.from({ length: n }, (_, i) => buy(`org${i}`, 50 + i * 17, at(fromMinute + i * 0.5)));

function young(trades: Trade[], poolAgeMinutes = LAUNCH_MIN_AGO): MarketSnapshot {
  return {
    ...healthyA(),
    pools: [pool("PoolA", { createdAt: isoAgo(poolAgeMinutes) })],
    token: token({ createdAt: isoAgo(poolAgeMinutes) }),
    trades,
  };
}

const bundleOf = (s: MarketSnapshot): Signal => score(s, 1000).signals.find((x) => x.id === "launch_bundle")!;

describe("launch_bundle", () => {
  it("is context only", () => expect(defaultPolicy.contextOnlySignals).toContain("launch_bundle"));

  it("finds a same-second cluster of similar-size buys from different wallets", () => {
    const cluster = [buy("b1", 1000, at(0.2)), buy("b2", 1050, at(0.2)), buy("b3", 1090, at(0.2))];
    const s = bundleOf(young([...cluster, ...organic(10, 1)]));
    const organicUsd = organic(10, 1).reduce((sum, t) => sum + t.volumeUsd, 0);
    expect(s.value).toBeCloseTo(Math.round((3140 * 1000) / (3140 + organicUsd)) / 10, 1);
    expect(s.reason).toMatch(/^1 group of 3 or more wallets bought about the same amount in the same second, making [\d.]+% of the \$[\d,]+ bought in the first 30 minutes \(limit 10%\)\./);
    expect(s.threshold).toContain("only recent trades");
    expect(s.status).toBe("caution");
    expect(s.reason).toContain("not yet validated by the benchmark");
  });

  it("counts several clusters", () => {
    const trades = [
      buy("a1", 500, at(0.1)), buy("a2", 520, at(0.1)), buy("a3", 540, at(0.1)),
      buy("c1", 200, at(0.3)), buy("c2", 205, at(0.3)), buy("c3", 210, at(0.3)), buy("c4", 215, at(0.3)),
      ...organic(5, 2),
    ];
    expect(bundleOf(young(trades)).reason).toMatch(/^2 groups of 3 or more wallets/);
  });

  it("passes when early buys are spread out", () => {
    const s = bundleOf(young(organic(12, 0.1)));
    expect(s.status).toBe("pass");
    expect(s.value).toBe(0);
    expect(s.reason).toMatch(/^0 groups of 3 or more wallets/);
  });

  describe("near misses are not clusters", () => {
    it("sizes more than 10% apart", () => {
      const trades = [buy("b1", 1000, at(0.2)), buy("b2", 1101, at(0.2)), buy("b3", 1250, at(0.2)), ...organic(5, 1)];
      expect(bundleOf(young(trades)).value).toBe(0);
    });
    it("the same wallet buying three times", () => {
      const trades = [buy("b1", 1000, at(0.2)), buy("b1", 1010, at(0.2)), buy("b1", 1020, at(0.2)), ...organic(5, 1)];
      expect(bundleOf(young(trades)).value).toBe(0);
    });
    it("only two wallets", () => {
      const trades = [buy("b1", 1000, at(0.2)), buy("b2", 1010, at(0.2)), ...organic(5, 1)];
      expect(bundleOf(young(trades)).value).toBe(0);
    });
    it("one second apart", () => {
      const trades = [buy("b1", 1000, at(0.2)), buy("b2", 1010, at(0.2, 1)), buy("b3", 1020, at(0.2, 2)), ...organic(5, 1)];
      expect(bundleOf(young(trades)).value).toBe(0);
    });
    it("sells in the same second", () => {
      const sells = ["s1", "s2", "s3"].map((w): Trade => ({ ...buy(w, 1000, at(0.2)), kind: "sell" }));
      expect(bundleOf(young([...sells, ...organic(5, 1)])).value).toBe(0);
    });
  });

  it("fails above 30% before the context cap, and the cap keeps the verdict", () => {
    const cluster = ["b1", "b2", "b3", "b4"].map((w) => buy(w, 5000, at(0.2)));
    const base = young([...cluster, ...organic(5, 1)]);
    const r = score(base, 1000);
    const s = r.signals.find((x) => x.id === "launch_bundle")!;
    expect(s.value!).toBeGreaterThan(defaultPolicy.launchBundleBuyPct.fail);
    expect(s.status).toBe("caution");
    const without = score({ ...base, trades: organic(5, 1) }, 1000);
    expect(r.verdict).toBe(without.verdict);
    expect(r.confidence).toBe(without.confidence);
  });

  it("is insufficient when the pool is older than 72h", () => {
    const s = bundleOf(young(organic(10, 0.1), 73 * 60));
    expect(s.status).toBe("insufficient");
    expect(s.reason).toBe("The first pool is 3 days old (limit 72h), so its launch trades are no longer in the sample.");
  });

  it("is insufficient when the earliest sampled trade is not near pool creation", () => {
    const s = bundleOf(young(organic(10, 20)));
    expect(s.status).toBe("insufficient");
    expect(s.reason).toContain("20 minutes after the first pool was created");
  });

  it("is insufficient with too few early buys", () => {
    expect(bundleOf(young(organic(3, 0.1))).status).toBe("insufficient");
  });

  it("ignores buys after the 30 minute launch window", () => {
    const late = ["b1", "b2", "b3"].map((w) => buy(w, 1000, at(45)));
    expect(bundleOf(young([...organic(6, 0.1), ...late])).value).toBe(0);
  });

  it("an insufficient bundle signal does not change a holds verdict", () => {
    const r = score(healthyA(), 1000);
    expect(r.signals.find((x) => x.id === "launch_bundle")!.status).toBe("insufficient");
    expect(r.verdict).toBe("holds");
    expect(r.confidence).toBe("high");
  });
});

describe("honeypot", () => {
  it("fails the exit test even with a clean quote", () => {
    const r = score({ ...healthyA(), token: token({ isHoneypot: true }) }, 1000);
    const exit = r.signals.find((x) => x.id === "exit_test")!;
    expect(exit.status).toBe("fail");
    expect(exit.source).toBe("coingecko");
    expect(exit.endpoint).toContain("/info");
    expect(exit.reason).toContain(HONEYPOT_REASON);
    expect(exit.reason).toContain("1.2%");
    expect(r.verdict).toBe("fails");
  });

  it("describes a depth-limited 1x sell without a loss figure", () => {
    const roundTrips = healthyA().roundTrips!.map((rt) =>
      rt.multiplier === 1 ? { ...rt, outUsd: null, lossPct: null, sellLimit: "exceeds_depth" as const, sellRoute: [] } : rt,
    );
    const r = score({ ...healthyA(), token: token({ isHoneypot: true }), roundTrips }, 1000);
    const exit = r.signals.find((x) => x.id === "exit_test")!;
    expect(exit.status).toBe("fail");
    expect(exit.value).toBeNull();
    expect(exit.reason).toBe(`${HONEYPOT_REASON}. Jupiter could not route the full sell back into the current pool in one swap at 1x, though smaller sells route.`);
  });

  it("fails without any quote instead of being insufficient", () => {
    const r = score({ ...healthyA(), token: token({ isHoneypot: true }), roundTrips: null }, 1000);
    expect(r.signals.find((x) => x.id === "exit_test")!.status).toBe("fail");
    expect(r.verdict).toBe("fails");
  });

  for (const flag of [false, "unknown", null, undefined] as const) {
    it(`does nothing when the flag is ${String(flag)}`, () => {
      const r = score({ ...healthyA(), token: token({ isHoneypot: flag }) }, 1000);
      expect(r.signals.find((x) => x.id === "exit_test")!.status).toBe("pass");
      expect(r.verdict).toBe("holds");
    });
  }

  it("a large quoted loss still fails through the loss band", () => {
    const r = score({ ...healthyA(), roundTrips: roundTrips(20, 25, 30) }, 1000);
    expect(r.signals.find((x) => x.id === "exit_test")!.reason).toContain("loses 25%");
  });
});

describe("developer holding", () => {
  it("is added to holder concentration reasoning without changing its status", () => {
    const plain = score(healthyA(), 1000).signals.find((x) => x.id === "holder_concentration")!;
    const r = score({ ...healthyA(), token: token({ developerHoldingPct: 12.5 }) }, 1000);
    const s = r.signals.find((x) => x.id === "holder_concentration")!;
    expect(s.status).toBe(plain.status);
    expect(s.value).toBe(plain.value);
    expect(s.reason).toContain("developer wallet holds 12.5% of supply");
    expect(r.verdict).toBe("holds");
  });
});

describe("insider info", () => {
  it("passes token info fields through to the result", () => {
    const r = score({
      ...healthyA(),
      token: token({
        developerAddress: "Dev111", developerHoldingPct: 1.04, isHoneypot: "unknown",
        holderDistribution: [{ bucket: "top_10", pct: 9 }, { bucket: "rest", pct: 91 }],
        launchpad: { graduationPct: 100, completed: true, completedAt: NOW, migratedPoolAddress: "PoolA" },
        gtScoreDetails: { pool: 1, transaction: 2, creation: 3, info: 4, holders: 5 },
      }),
    }, 1000);
    expect(r.insider).toMatchObject({
      developerHoldingPct: 1.04, isHoneypot: "unknown", gtScore: 70, holderCount: 12_000,
      launchpad: { completed: true }, endpoint: "/onchain/networks/solana/tokens/{token_address}/info",
    });
  });

  it("is null without token info", () => expect(score({ ...healthyA(), token: null }, 1000).insider).toBeNull());
});
