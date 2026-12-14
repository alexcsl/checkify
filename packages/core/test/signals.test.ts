import { describe, expect, it } from "vitest";
import { defaultPolicy, score } from "../src/index.ts";
import type { Holder, MarketSnapshot, Signal, SignalId, Status, Trade } from "../src/types.ts";
import { healthyA, isoAgo, pool, roundTrips, token, tradesFrom, type TradeSpec } from "./scenarios.ts";

const snap = (overrides: Partial<MarketSnapshot>): MarketSnapshot => ({ ...healthyA(), ...overrides });

function sig(s: MarketSnapshot, id: SignalId, sizeUsd = 1000): Signal {
  const found = score(s, sizeUsd).signals.find((x) => x.id === id);
  if (!found) throw new Error(`missing signal ${id}`);
  return found;
}

const expectStatus = (s: MarketSnapshot, id: SignalId, status: Status, sizeUsd = 1000) =>
  expect(sig(s, id, sizeUsd).status).toBe(status);

const repeat = (n: number, f: (i: number) => TradeSpec): TradeSpec[] => Array.from({ length: n }, (_, i) => f(i));

describe("volume_concentration", () => {
  const trades = (topEach: number, others: number) =>
    tradesFrom([
      ...repeat(5, (i) => ({ wallet: `top${i}`, kind: "buy", volumeUsd: topEach })),
      ...repeat(others, (i) => ({ wallet: `o${i}`, kind: "buy", volumeUsd: 10 })),
    ]);

  it("passes at exactly 40%", () => {
    const s = sig(snap({ trades: trades(100, 75) }), "volume_concentration");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(40);
    expect(s.reason).toContain("40%");
  });
  it("passes just below 40%", () => expectStatus(snap({ trades: trades(100, 76) }), "volume_concentration", "pass"));
  it("cautions just above 40%", () => expectStatus(snap({ trades: trades(100, 74) }), "volume_concentration", "caution"));
  it("cautions at exactly 70%", () => expectStatus(snap({ trades: trades(140, 30) }), "volume_concentration", "caution"));
  it("cautions just below 70%", () => expectStatus(snap({ trades: trades(140, 31) }), "volume_concentration", "caution"));
  it("caps at caution just above 70% because it is context only", () => expectStatus(snap({ trades: trades(140, 29) }), "volume_concentration", "caution"));
  it("falls back to top traders when trades are null", () => {
    const s = sig(
      snap({
        trades: null,
        topTraders: [
          ...Array.from({ length: 5 }, (_, i) => ({ wallet: `top${i}`, buyUsd: 100, sellUsd: 0 })),
          ...Array.from({ length: 75 }, (_, i) => ({ wallet: `o${i}`, buyUsd: 10, sellUsd: 0 })),
        ],
      }),
      "volume_concentration",
    );
    expect(s.status).toBe("pass");
    expect(s.endpoint).toContain("top_traders");
  });
  it("is insufficient with no trades and no top traders", () =>
    expectStatus(snap({ trades: null, topTraders: null }), "volume_concentration", "insufficient"));
});

describe("round_trip_wallets", () => {
  const filler = (other: number, count = 20): TradeSpec[] => {
    const base = Math.round(other / count);
    return repeat(count, (i) => ({ wallet: `f${i}`, kind: "buy", volumeUsd: i === count - 1 ? other - base * (count - 1) : base }));
  };
  const washer = (wallet: string, legs: number[], pools: string[] = ["PoolA"]): TradeSpec[] =>
    legs.map((v, i) => ({ wallet, kind: i % 2 === 0 ? "buy" : "sell", volumeUsd: v, pool: pools[i % pools.length] }));
  const trades = (wash: number, other: number) =>
    tradesFrom([...washer("rt", [1, 1, 1, 1].map(() => wash / 4)), ...filler(other)]);
  const sameTime = (ts: Trade[], pairs: Array<[number, number]>): Trade[] => {
    const out = ts.map((t) => ({ ...t }));
    for (const [a, b] of pairs) out[b]!.blockTime = out[a]!.blockTime;
    return out;
  };

  it("passes at exactly 10%", () => {
    const s = sig(snap({ trades: trades(100, 900) }), "round_trip_wallets");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(10);
  });
  it("passes just below 10%", () => expectStatus(snap({ trades: trades(100, 901) }), "round_trip_wallets", "pass"));
  it("cautions just above 10%", () => expectStatus(snap({ trades: trades(100, 899) }), "round_trip_wallets", "caution"));
  it("cautions at exactly 30%", () => {
    const s = sig(snap({ trades: trades(300, 700) }), "round_trip_wallets");
    expect(s.status).toBe("caution");
    expect(s.value).toBe(30);
  });
  it("cautions just below 30%", () => expectStatus(snap({ trades: trades(300, 701) }), "round_trip_wallets", "caution"));
  it("fails just above 30%", () => expectStatus(snap({ trades: trades(300, 699) }), "round_trip_wallets", "fail"));
  it("passes caution-band round trips when pools are deep", () => {
    const deepPools = healthyA().pools.map((p) => ({ ...p, reserveUsd: 300_000 }));
    const s = sig(snap({ trades: trades(200, 800), pools: deepPools, roundTrips: roundTrips(0.1, 0.1, 0.3) }), "round_trip_wallets");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(20);
    expect(s.reason).toContain("market making");
    expect(s.reason).not.toContain("circles");
  });
  it("describes plain round trips in plain words", () => {
    const s = sig(snap({ trades: trades(200, 800) }), "round_trip_wallets");
    expect(s.status).toBe("caution");
    expect(s.reason).toBe("1 wallet bought and sold about the same amount in one pool, making 20% of sampled volume (limit 10%).");
  });
  it("reads deep-pool round trips as concentrated trading that may be market making", () => {
    const deepPools = [pool("PoolA", { reserveUsd: 2_900_000 })];
    const s = sig(snap({ trades: trades(784, 216), pools: deepPools, roundTrips: roundTrips(0.03, 0.06, 0.1) }), "round_trip_wallets");
    expect(s.status).toBe("caution");
    expect(s.value).toBe(78.4);
    expect(s.reason).toBe(
      "Trading is concentrated in one pool: 1 wallet buying and selling about the same amount made 78.4% of sampled volume (limit 10%). The pools hold $2,900,000 and selling 3x your size back loses only 0.1%, so this may be market making; capped at Caution.",
    );
  });
  it("says how many trades it needs when the sample is small", () => {
    const s = sig(snap({ trades: tradesFrom(washer("rt", [5, 5, 5])) }), "round_trip_wallets");
    expect(s.status).toBe("insufficient");
    expect(s.reason).toBe("Only 3 trades in the sample; we need 20.");
  });
  it("keeps caution when the 3x round trip is costly even with deep pools", () => {
    const deepPools = healthyA().pools.map((p) => ({ ...p, reserveUsd: 300_000 }));
    const costly = roundTrips(0.5, 1, 2);
    expectStatus(snap({ trades: trades(200, 800), pools: deepPools, roundTrips: costly }), "round_trip_wallets", "caution");
  });
  it("caps above 30% at caution when pools are deep and 3x exit loss is at most 1%", () => {
    const deepPools = [pool("PoolA", { reserveUsd: 250_000 })];
    const s = sig(snap({ trades: trades(400, 600), pools: deepPools, roundTrips: roundTrips(0.2, 0.4, 0.56) }), "round_trip_wallets");
    expect(s.status).toBe("caution");
    expect(s.value).toBe(40);
    expect(s.reason).toContain("capped at Caution");

    expectStatus(snap({ trades: trades(300, 699), pools: deepPools, roundTrips: roundTrips(0.1, 0.1, 1) }), "round_trip_wallets", "caution");
    expectStatus(snap({ trades: trades(400, 600), pools: [pool("PoolA", { reserveUsd: 249_999 })], roundTrips: roundTrips(0.2, 0.4, 0.56) }), "round_trip_wallets", "fail");
    expectStatus(snap({ trades: trades(400, 600), pools: deepPools, roundTrips: roundTrips(0.2, 0.4, 1.01) }), "round_trip_wallets", "fail");
  });
  it("excludes arbitrage wallets trading two pools", () => {
    const t = tradesFrom([...washer("arb", [150, 150, 150, 150], ["PoolA", "PoolB"]), ...filler(400)]);
    expect(sig(snap({ trades: t }), "round_trip_wallets").value).toBe(0);
    const single = tradesFrom([...washer("arb", [150, 150, 150, 150]), ...filler(400)]);
    expect(sig(snap({ trades: single }), "round_trip_wallets").value).toBe(60);
  });
  it("excludes same-second sandwich buy and sell pairs", () => {
    const mixed = sameTime(tradesFrom([...washer("w", [50, 50, 50, 50, 100, 100]), ...filler(600)]), [[4, 5]]);
    expect(sig(snap({ trades: mixed }), "round_trip_wallets").value).toBe(20);
    const sandwichOnly = sameTime(tradesFrom([...washer("s", [100, 100, 100, 100]), ...filler(600)]), [[0, 1], [2, 3]]);
    expect(sig(snap({ trades: sandwichOnly }), "round_trip_wallets").value).toBe(0);
  });
  it("needs at least 4 remaining trades per wallet", () => {
    const t = tradesFrom([...washer("w", [100, 200, 100]), ...filler(600)]);
    expect(sig(snap({ trades: t }), "round_trip_wallets").value).toBe(0);
  });
  it("includes a net position of exactly 20% and excludes one over 20%", () => {
    const at = tradesFrom([...washer("w", [150, 100, 150, 100]), ...filler(500)]);
    expect(sig(snap({ trades: at }), "round_trip_wallets").value).toBe(50);
    const over = tradesFrom([...washer("w", [150, 99.5, 150, 99.5]), ...filler(500)]);
    expect(sig(snap({ trades: over }), "round_trip_wallets").value).toBe(0);
  });
  it("is insufficient under 20 sampled trades", () => {
    expectStatus(snap({ trades: tradesFrom([...washer("rt", [50, 50, 50, 50]), ...filler(3000, 15)]) }), "round_trip_wallets", "insufficient");
    expectStatus(snap({ trades: tradesFrom([...washer("rt", [50, 50, 50, 50]), ...filler(3000, 16)]) }), "round_trip_wallets", "pass");
  });
  it("is insufficient with no data", () => expectStatus(snap({ trades: null, topTraders: null }), "round_trip_wallets", "insufficient"));
});

describe("size_uniformity", () => {
  const trades = (cluster: number) =>
    tradesFrom([
      ...repeat(cluster, (i) => ({ wallet: `c${i}`, kind: "buy", volumeUsd: 100 })),
      ...repeat(100 - cluster, (i) => ({ wallet: `d${i}`, kind: "buy", volumeUsd: Math.round(200 * 1.05 ** i * 100) / 100 })),
    ]);

  it("passes at exactly 25%", () => {
    const s = sig(snap({ trades: trades(25) }), "size_uniformity");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(25);
  });
  it("passes just below 25%", () => expectStatus(snap({ trades: trades(24) }), "size_uniformity", "pass"));
  it("cautions just above 25%", () => expectStatus(snap({ trades: trades(26) }), "size_uniformity", "caution"));
  it("cautions at exactly 50%", () => expectStatus(snap({ trades: trades(50) }), "size_uniformity", "caution"));
  it("cautions just below 50%", () => expectStatus(snap({ trades: trades(49) }), "size_uniformity", "caution"));
  it("fails just above 50%", () => expectStatus(snap({ trades: trades(51) }), "size_uniformity", "fail"));
  const spread = (n: number): TradeSpec[] =>
    repeat(n, (i) => ({ wallet: `d${i}`, kind: "buy", volumeUsd: Math.round(200 * 1.05 ** i * 100) / 100 }));
  const at = (n: number, usd: number, prefix: string): TradeSpec[] => repeat(n, (i) => ({ wallet: `${prefix}${i}`, kind: "buy", volumeUsd: usd }));

  it("groups sizes within 1% and splits sizes further apart", () => {
    const near = tradesFrom([...at(13, 100, "a"), ...at(13, 100.9, "b"), ...spread(24)]);
    const far = tradesFrom([...at(13, 100, "a"), ...at(13, 101.5, "b"), ...spread(24)]);
    expect(sig(snap({ trades: near }), "size_uniformity").value).toBe(52);
    expect(sig(snap({ trades: far }), "size_uniformity").value).toBe(26);
  });
  it("uses a sliding window so a leading trade does not split a cluster", () => {
    const t = tradesFrom([...at(1, 99.5, "lead"), ...at(20, 100.4, "a"), ...at(20, 101.0, "b"), ...spread(9)]);
    const s = sig(snap({ trades: t }), "size_uniformity");
    expect(s.value).toBe(80);
    expect(s.status).toBe("fail");
  });
  it("ignores trades under $1", () => {
    const t = tradesFrom([...at(100, 0.5, "dust"), ...at(25, 100, "c"), ...spread(25)]);
    const s = sig(snap({ trades: t }), "size_uniformity");
    expect(s.value).toBe(50);
    expect(s.reason).toBe("25 of 50 sampled trades (50%) are almost the same size, about $100 (limit 25%).");
  });
  it("is insufficient under 50 trades of at least $1", () => {
    const few = sig(snap({ trades: tradesFrom([...at(100, 0.5, "dust"), ...spread(49)]) }), "size_uniformity");
    expect(few.status).toBe("insufficient");
    expect(few.reason).toBe("Only 49 trades of $1 or more in the sample; we need 50.");
    expectStatus(snap({ trades: tradesFrom([...at(100, 0.5, "dust"), ...spread(50)]) }), "size_uniformity", "pass");
  });
  it("is insufficient when trades are null or all dust", () => {
    expectStatus(snap({ trades: null }), "size_uniformity", "insufficient");
    expectStatus(snap({ trades: tradesFrom([{ wallet: "a", kind: "buy", volumeUsd: 0.2 }]) }), "size_uniformity", "insufficient");
  });
});

describe("turnover", () => {
  const pools = (volume: number) => [pool("PoolA", { reserveUsd: 100_000, volume24hUsd: volume })];

  it("passes at exactly 10x", () => {
    const s = sig(snap({ pools: pools(1_000_000) }), "turnover");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(10);
  });
  it("passes just below 10x", () => expectStatus(snap({ pools: pools(999_900) }), "turnover", "pass"));
  it("cautions just above 10x", () => expectStatus(snap({ pools: pools(1_000_100) }), "turnover", "caution"));
  it("cautions at exactly 50x", () => expectStatus(snap({ pools: pools(5_000_000) }), "turnover", "caution"));
  it("cautions just below 50x", () => expectStatus(snap({ pools: pools(4_999_900) }), "turnover", "caution"));
  it("fails just above 50x", () => expectStatus(snap({ pools: pools(5_000_100) }), "turnover", "fail"));
  it("sums volume and reserves across pools", () => {
    const s = sig(
      snap({ pools: [pool("A", { reserveUsd: 100_000, volume24hUsd: 100_000 }), pool("B", { reserveUsd: 100_000, volume24hUsd: 500_000 })] }),
      "turnover",
    );
    expect(s.value).toBe(3);
  });
  it("is insufficient with no pools", () => expectStatus(snap({ pools: [] }), "turnover", "insufficient"));
  it("does not divide by a drained pool", () => {
    const s = sig(snap({ pools: [pool("A", { reserveUsd: 0.0000759, volume24hUsd: 4_069_223 })] }), "turnover");
    expect(s.status).toBe("insufficient");
    expect(s.value).toBeNull();
    expect(s.reason).toBe("Pools hold under $1 in reserves, so 24h volume of $4,069,223 cannot be compared to them. The pool looks drained.");
  });
});

describe("pool_divergence", () => {
  const pools = (price: number, reserveB = 5000) => [
    pool("PoolA", { priceUsd: 100, reserveUsd: 10_000 }),
    pool("PoolB", { priceUsd: price, reserveUsd: reserveB }),
  ];

  it("passes at exactly 3%", () => {
    const s = sig(snap({ pools: pools(103) }), "pool_divergence");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(3);
  });
  it("passes just below 3%", () => expectStatus(snap({ pools: pools(102.9) }), "pool_divergence", "pass"));
  it("cautions just above 3%", () => expectStatus(snap({ pools: pools(103.1) }), "pool_divergence", "caution"));
  it("cautions at exactly 10%", () => expectStatus(snap({ pools: pools(110) }), "pool_divergence", "caution"));
  it("cautions just below 10%", () => expectStatus(snap({ pools: pools(109.9) }), "pool_divergence", "caution"));
  it("fails just above 10%", () => expectStatus(snap({ pools: pools(110.1) }), "pool_divergence", "fail"));
  it("measures deviation from the reserve-weighted median", () => {
    const s = sig(
      snap({
        pools: [
          pool("A", { priceUsd: 100, reserveUsd: 50_000 }),
          pool("B", { priceUsd: 101, reserveUsd: 10_000 }),
          pool("C", { priceUsd: 120, reserveUsd: 10_000 }),
        ],
      }),
      "pool_divergence",
    );
    expect(s.value).toBe(20);
    expect(s.status).toBe("fail");
  });
  it("passes without a measured value when only one pool is big enough to compare", () => {
    const s = sig(snap({ pools: pools(150, 999) }), "pool_divergence");
    expect(s.status).toBe("pass");
    expect(s.value).toBeNull();
    expect(s.reason).toBe("No two pools are big and active enough to compare; each needs $1,000 and trades in the last 24h.");
  });
  it("names a single pool plainly and leaves the verdict alone", () => {
    const one = snap({ pools: [healthyA().pools[0]!] });
    const s = sig(one, "pool_divergence");
    expect(s).toMatchObject({ status: "pass", value: null, reason: "Only one pool, nothing to compare." });
    expect(score(one, 1000).verdict).toBe(score(snap({}), 1000).verdict);
  });
  it("never passes drained or missing pools", () => {
    const drained = sig(snap({ pools: [pool("PoolA", { reserveUsd: 0, volume24hUsd: 5000 })] }), "pool_divergence");
    expect(drained).toMatchObject({ status: "insufficient", value: null, reason: "The pools hold no money, so there are no prices to compare." });
    const none = sig(snap({ pools: [] }), "pool_divergence");
    expect(none).toMatchObject({ status: "insufficient", value: null, reason: "No pools were found, so there are no prices to compare." });
  });
  it("words a price gap plainly", () => {
    expect(sig(snap({ pools: pools(104) }), "pool_divergence").reason).toBe(
      "The biggest price gap is 4%: pool PoolB on raydium against the typical price across 2 pools (limit 3%).",
    );
  });
  it("ignores a pool with under 1% of 24h volume", () => {
    const inactive = [pool("PoolA", { priceUsd: 100, reserveUsd: 10_000, volume24hUsd: 1_000_000 }), pool("PoolB", { priceUsd: 150, reserveUsd: 5000, volume24hUsd: 10_000 })];
    const s = sig(snap({ pools: inactive }), "pool_divergence");
    expect(s.status).toBe("pass");
    expect(s.value).toBeNull();
    const active = [inactive[0]!, { ...inactive[1]!, volume24hUsd: 20_000 }];
    expectStatus(snap({ pools: active }), "pool_divergence", "fail");
  });
  it("ignores stonkfun and pump-fun pools", () => {
    for (const dex of ["stonkfun", "pump-fun"]) {
      const s = sig(snap({ pools: [pool("PoolA", { priceUsd: 100, reserveUsd: 10_000 }), pool("PoolB", { dex, priceUsd: 150, reserveUsd: 5000 })] }), "pool_divergence");
      expect(s.status).toBe("pass");
      expect(s.value).toBeNull();
    }
  });
  it("caps at caution when only a small, low-volume pool diverges", () => {
    const stale = [
      pool("PoolA", { priceUsd: 100, reserveUsd: 500_000, volume24hUsd: 1_000_000 }),
      pool("PoolB", { priceUsd: 100.5, reserveUsd: 400_000, volume24hUsd: 800_000 }),
      pool("Stale", { priceUsd: 160, reserveUsd: 20_000, volume24hUsd: 30_000 }),
    ];
    const s = sig(snap({ pools: stale }), "pool_divergence");
    expect(s.value).toBe(60);
    expect(s.status).toBe("caution");
    expect(s.reason).toContain("capped at Caution");
    const busy = [stale[0]!, stale[1]!, { ...stale[2]!, volume24hUsd: 400_000 }];
    expectStatus(snap({ pools: busy }), "pool_divergence", "fail");
  });
});

describe("holder_concentration", () => {
  const holders = (each: number, last = each): Holder[] => [
    { address: "pool", pct: 60, isPool: true },
    ...Array.from({ length: 9 }, (_, i) => ({ address: `h${i}`, pct: each, isPool: false })),
    { address: "h9", pct: last, isPool: false },
    { address: "h10", pct: Math.min(1, last), isPool: false },
  ];

  it("passes at exactly 50% excluding pools", () => {
    const s = sig(snap({ topHolders: holders(5) }), "holder_concentration");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(50);
    expect(s.source).toBe("coingecko");
    expect(s.endpoint).toBe("/onchain/networks/solana/tokens/{token_address}/top_holders; solana rpc getMultipleAccounts");
  });
  it("passes just below 50%", () => expectStatus(snap({ topHolders: holders(5, 4.9) }), "holder_concentration", "pass"));
  it("cautions just above 50%", () => expectStatus(snap({ topHolders: holders(5, 5.1) }), "holder_concentration", "caution"));
  it("cautions at exactly 80%", () => expectStatus(snap({ topHolders: holders(8) }), "holder_concentration", "caution"));
  it("cautions just below 80%", () => expectStatus(snap({ topHolders: holders(8, 7.9) }), "holder_concentration", "caution"));
  it("fails just above 80%", () => expectStatus(snap({ topHolders: holders(8, 8.1) }), "holder_concentration", "fail"));
  it("falls back to token info and caps at caution", () => {
    const s = sig(snap({ topHolders: null, token: token({ top10HolderPct: 20 }) }), "holder_concentration");
    expect(s.status).toBe("caution");
    expect(s.endpoint).toContain("/info");
  });
  it("caps token info fallback above pass at insufficient instead of failing", () => {
    const high = sig(snap({ topHolders: null, token: token({ top10HolderPct: 85 }) }), "holder_concentration");
    expect(high.status).toBe("insufficient");
    expect(high.value).toBe(85);
    expect(high.endpoint).toContain("/info");
    const mid = sig(snap({ topHolders: null, token: token({ top10HolderPct: 65 }) }), "holder_concentration");
    expect(mid.status).toBe("insufficient");
    expect(mid.value).toBe(65);
  });
  it("caps concentration above 80% at caution for verified CoinGecko RWAs", () => {
    const s = sig(snap({ topHolders: holders(9.5), token: token({ rwaAssetType: "stock" }) }), "holder_concentration");
    expect(s.status).toBe("caution");
    expect(s.value).toBe(95);
    expect(s.reason).toBe(
      "Top 10 wallets hold 95% of supply, not counting pools (limit 50%). CoinGecko lists this as a tokenized stock. Issuer and custodian accounts can hold a large share of the supply, so this is capped at Caution.",
    );
    const fb = sig(snap({ topHolders: null, token: token({ top10HolderPct: 92, rwaAssetType: "stock" }) }), "holder_concentration");
    expect(fb.status).toBe("insufficient");
  });
  it("explains custodian holdings for any tokenized asset and drops the developer wallet note", () => {
    const s = sig(snap({ topHolders: holders(7.51), token: token({ rwaAssetType: "stock", developerHoldingPct: 0 }) }), "holder_concentration");
    expect(s.status).toBe("caution");
    expect(s.reason).toBe(
      "Top 10 wallets hold 75.1% of supply, not counting pools (limit 50%). CoinGecko lists this as a tokenized stock. Issuer and custodian accounts can hold a large share of the supply.",
    );
    const rpc = sig(snap({ topHolders: holders(4), token: token({ rwaAssetType: "stock", rwaSource: "solana_rpc" }) }), "holder_concentration");
    expect(rpc.reason).toBe(
      "Top 10 wallets hold 40% of supply, not counting pools (limit 50%). This is a tokenized stock. Issuer and custodian accounts can hold a large share of the supply.",
    );
    const plain = sig(snap({ topHolders: holders(4), token: token({ developerHoldingPct: 12.5 }) }), "holder_concentration");
    expect(plain.reason).toBe("Top 10 wallets hold 40% of supply, not counting pools (limit 50%). The developer wallet holds 12.5% of supply; this does not change the result.");
  });
  it("treats unlooked-up holders in top 10 as unread and ignores unlooked-up tail past top 10", () => {
    const unreadInTop10: Holder[] = [
      ...Array.from({ length: 12 }, (_, i) => ({ address: `pool${i}`, pct: 2, isPool: true })),
      ...Array.from({ length: 8 }, (_, i) => ({ address: `h${i}`, pct: 5, isPool: false })),
      { address: "u21", pct: 10, isPool: null },
      { address: "u22", pct: 10, isPool: null },
    ];
    expectStatus(snap({ topHolders: unreadInTop10 }), "holder_concentration", "insufficient");

    const unreadOnlyInTail: Holder[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ address: `h${i}`, pct: 8.5, isPool: false })),
      ...Array.from({ length: 10 }, (_, i) => ({ address: `mid${i}`, pct: 0.5, isPool: false })),
      ...Array.from({ length: 20 }, (_, i) => ({ address: `u${i}`, pct: 0.1, isPool: null })),
    ];
    const tailSig = sig(snap({ topHolders: unreadOnlyInTail }), "holder_concentration");
    expect(tailSig.status).toBe("fail");
    expect(tailSig.value).toBe(85);
  });
  it("is insufficient when unread owners would push concentration over the pass line", () => {
    const unread = holders(8, 8.1).map((h) => (h.isPool ? h : { ...h, isPool: null }));
    const s = sig(snap({ topHolders: unread, token: token({ top10HolderPct: 95 }) }), "holder_concentration");
    expect(s.status).toBe("insufficient");
    expect(s.reason).toBe("Top 10 wallets hold 80.1% of supply, but some may be pools we could not identify (limit 50%).");
  });
  it("still passes when unread owners counted as holders stay under the pass line", () => {
    const unread = holders(4, 2).map((h) => (h.isPool ? h : { ...h, isPool: null }));
    const s = sig(snap({ topHolders: unread }), "holder_concentration");
    expect(s.status).toBe("pass");
    expect(s.reason).toBe("Top 10 wallets hold 38% of supply, even counting accounts we could not identify (limit 50%).");
  });
  it("is insufficient with no holder data", () => {
    expectStatus(snap({ topHolders: null, token: token({ top10HolderPct: null }) }), "holder_concentration", "insufficient");
    expectStatus(snap({ topHolders: null, token: null }), "holder_concentration", "insufficient");
  });
});

describe("authorities", () => {
  it("passes when revoked with no risky extensions", () => expectStatus(snap({}), "authorities", "pass"));
  it("fails with an active freeze authority", () => {
    const s = sig(snap({ token: token({ freezeAuthority: "Freeze111111111111111111111111111" }) }), "authorities");
    expect(s.status).toBe("fail");
    expect(s.source).toBe("solana_rpc");
    expect(s.endpoint).toBe("solana rpc getAccountInfo");
  });
  it("cautions with an active mint authority", () =>
    expectStatus(snap({ token: token({ mintAuthority: "Mint1111111111111111111111111111" }) }), "authorities", "caution"));
  it("cautions when authorities are unknown", () => {
    expectStatus(snap({ token: token({ mintAuthority: "unknown" }) }), "authorities", "caution");
    expectStatus(snap({ token: token({ freezeAuthority: "unknown" }) }), "authorities", "caution");
    const s = sig(snap({ token: token({ mintAuthority: "unknown", freezeAuthority: "unknown" }) }), "authorities");
    expect(s.status).toBe("caution");
    expect(s.reason).toContain("Token-2022 extensions could not be read");
  });
  it("cautions on Token-2022 transfer fee or hook", () => {
    expectStatus(snap({ token: token({ isToken2022: true, extensions: ["transferFeeConfig"] }) }), "authorities", "caution");
    expectStatus(snap({ token: token({ isToken2022: true, extensions: ["TransferHook"] }) }), "authorities", "caution");
  });
  it("passes Token-2022 with harmless extensions", () =>
    expectStatus(snap({ token: token({ isToken2022: true, extensions: ["metadataPointer", "tokenMetadata"] }) }), "authorities", "pass"));
  it("fails on dangerous Token-2022 extensions", () => {
    for (const e of ["permanentDelegate", "pausableConfig", "nonTransferable", "defaultAccountState"]) {
      expectStatus(snap({ token: token({ isToken2022: true, extensions: [e] }) }), "authorities", "fail");
    }
  });
  it("cautions on unrecognised Token-2022 extensions", () =>
    expectStatus(snap({ token: token({ isToken2022: true, extensions: ["someFutureExtension"] }) }), "authorities", "caution"));
  it("is insufficient with no token info", () => expectStatus(snap({ token: null }), "authorities", "insufficient"));
  describe("tokenized RWA", () => {
    const xStock = (rwaAssetType: string | null, overrides = {}) =>
      token({
        rwaAssetType,
        isToken2022: true,
        freezeAuthority: "Freeze111111111111111111111111111",
        extensions: ["permanentDelegate", "pausableConfig", "defaultAccountState", "metadataPointer"],
        ...overrides,
      });

    it("cautions on issuer controls when CoinGecko lists it as an RWA", () => {
      const s = sig(snap({ token: xStock("stock") }), "authorities");
      expect(s.status).toBe("caution");
      expect(s.source).toBe("solana_rpc");
      expect(s.endpoint).toBe("solana rpc getAccountInfo; coingecko /rwas/list");
      expect(s.value).toBe(4);
      expect(s.reason).toContain("tokenized stock");
    });
    it("cautions on each control alone for an RWA", () => {
      for (const overrides of [
        { extensions: [] },
        { freezeAuthority: null, extensions: ["permanentDelegate"] },
        { freezeAuthority: null, extensions: ["pausable"] },
        { freezeAuthority: null, extensions: ["defaultAccountState"] },
      ]) {
        const s = sig(snap({ token: xStock("stock", overrides) }), "authorities");
        expect(s.status).toBe("caution");
        expect(s.endpoint).toBe("solana rpc getAccountInfo; coingecko /rwas/list");
      }
    });
    it("credits Solana RPC alone when the issuer authorities, not CoinGecko, identify the asset", () => {
      const s = sig(snap({ token: xStock("stock", { rwaSource: "solana_rpc" }) }), "authorities");
      expect(s.status).toBe("caution");
      expect(s.source).toBe("solana_rpc");
      expect(s.endpoint).toBe("solana rpc getAccountInfo");
      expect(s.reason).toBe(
        "Its on-chain issuer authorities mark this token as a tokenized stock. Its issuer can freeze accounts, move or burn holder tokens, pause transfers, start new accounts frozen, which is standard for regulated tokenized assets but means the issuer, not the market, has final control.",
      );
    });
    it("fails the same token without rwaAssetType", () => {
      expectStatus(snap({ token: xStock(null) }), "authorities", "fail");
      expectStatus(snap({ token: xStock(null, { freezeAuthority: null }) }), "authorities", "fail");
    });
    it("keeps tokenized asset context when RPC mint authorities are unknown", () => {
      const s = sig(snap({
        token: xStock("stock", { mintAuthority: "unknown", freezeAuthority: "unknown", extensions: [] }),
      }), "authorities");
      expect(s.status).toBe("caution");
      expect(s.source).toBe("solana_rpc");
      expect(s.endpoint).toBe("solana rpc getAccountInfo; coingecko /rwas/list");
      expect(s.reason).toContain("tokenized stock");
      expect(s.reason).toContain("could not be read");
    });
    it("always fails when an RWA has nonTransferable extension", () => {
      const s = sig(snap({ token: xStock("stock", { extensions: ["permanentDelegate", "nonTransferable"] }) }), "authorities");
      expect(s.status).toBe("fail");
      expect(s.source).toBe("solana_rpc");
      expect(s.reason).toContain("non-transferable");
    });
    it("includes transferFeeConfig, transferHook and unknown extensions in RWA caution reason", () => {
      const s = sig(snap({
        token: xStock("stock", { extensions: ["permanentDelegate", "transferFeeConfig", "transferHook", "someFutureExt"] }),
      }), "authorities");
      expect(s.status).toBe("caution");
      expect(s.source).toBe("solana_rpc");
      expect(s.endpoint).toBe("solana rpc getAccountInfo; coingecko /rwas/list");
      expect(s.reason).toContain("tokenized stock");
      expect(s.reason).toContain("transfer fee");
      expect(s.reason).toContain("transfer hook");
      expect(s.reason).toContain("somefutureext");
    });
    it("falls through to the normal checks for an RWA with no controls", () => {
      const clean = sig(snap({ token: xStock("stock", { freezeAuthority: null, extensions: ["metadataPointer"] }) }), "authorities");
      expect(clean.status).toBe("pass");
      expect(clean.source).toBe("solana_rpc");
      const fee = sig(snap({ token: xStock("stock", { freezeAuthority: null, extensions: ["transferFeeConfig"] }) }), "authorities");
      expect(fee.status).toBe("caution");
      expect(fee.source).toBe("solana_rpc");
    });
  });
});

describe("liquidity_age", () => {
  const s = (reserve: number, ageHours: number | null) =>
    snap({
      token: token({ createdAt: null }),
      pools: [pool("PoolA", { reserveUsd: reserve, createdAt: ageHours === null ? null : isoAgo(ageHours * 60) })],
    });

  it("passes at exactly $50k and 24h", () => {
    const x = sig(s(50_000, 24), "liquidity_age");
    expect(x.status).toBe("pass");
    expect(x.value).toBe(50_000);
    expect(x.reason).toContain("$50,000");
  });
  it("passes just above the reserve minimum", () => expectStatus(s(50_001, 30), "liquidity_age", "pass"));
  it("cautions just below the reserve minimum", () => expectStatus(s(49_999, 30), "liquidity_age", "caution"));
  it("uses 20x size when larger than $50k", () => {
    expectStatus(s(199_999, 30), "liquidity_age", "caution", 10_000);
    expectStatus(s(200_000, 30), "liquidity_age", "pass", 10_000);
  });
  it("cautions just under 24h", () => expectStatus(s(100_000, 23.9), "liquidity_age", "caution"));
  it("fails below 5x size and cautions at exactly 5x", () => {
    expectStatus(s(4_999, 30), "liquidity_age", "fail");
    expectStatus(s(5_000, 30), "liquidity_age", "caution");
    expectStatus(s(5_001, 30), "liquidity_age", "caution");
  });
  it("uses the younger of token age and earliest pool age", () => {
    const x = snap({ token: token({ createdAt: isoAgo(60 * 24 * 30) }), pools: [pool("PoolA", { createdAt: isoAgo(60) })] });
    expectStatus(x, "liquidity_age", "caution");
  });
  it("is insufficient with no age", () => expectStatus(s(100_000, null), "liquidity_age", "insufficient"));
  it("fails on thin reserve even with no age", () => expectStatus(s(100, null), "liquidity_age", "fail"));
  it("fails a drained $0 pool", () => {
    const x = sig(s(0, 30), "liquidity_age", 500);
    expect(x).toMatchObject({ status: "fail", value: 0, reason: "Pools hold $0 in reserves, under 5x the $500 trade size ($2,500)." });
  });
  it("is insufficient with no pools", () => expectStatus(snap({ pools: [] }), "liquidity_age", "insufficient"));
});

describe("sample_sufficiency", () => {
  const trades = (n: number, wallets: number, span: number) =>
    tradesFrom(repeat(n, (i) => ({ wallet: `w${i % wallets}`, kind: "buy", volumeUsd: 10 + i })), span);

  it("passes at exactly the minimums", () => {
    const x = sig(snap({ trades: trades(200, 100, 120) }), "sample_sufficiency");
    expect(x.status).toBe("pass");
    expect(x.value).toBe(200);
  });
  it("passes just above the minimums", () => expectStatus(snap({ trades: trades(201, 101, 121) }), "sample_sufficiency", "pass"));
  it("is insufficient just below each minimum", () => {
    expectStatus(snap({ trades: trades(199, 100, 120) }), "sample_sufficiency", "insufficient");
    expectStatus(snap({ trades: trades(200, 99, 120) }), "sample_sufficiency", "insufficient");
    expectStatus(snap({ trades: trades(200, 100, 119) }), "sample_sufficiency", "insufficient");
  });
  it("is insufficient with null trades and never fails", () => {
    expectStatus(snap({ trades: null }), "sample_sufficiency", "insufficient");
    expect(sig(snap({ trades: trades(2, 1, 1) }), "sample_sufficiency").status).not.toBe("fail");
  });
  it("passes a short span when a pool hit the 300-trade API cap", () => {
    const x = sig(snap({ trades: trades(300, 110, 18) }), "sample_sufficiency");
    expect(x.status).toBe("pass");
    expect(x.value).toBe(300);
    expect(x.reason).toBe("300 trades from 110 wallets over 18 minutes. Trading is heavy, so a shorter window is enough.");
  });
  it("is insufficient on a short span below the cap and names the span", () => {
    const x = sig(snap({ trades: trades(299, 110, 18) }), "sample_sufficiency");
    expect(x.status).toBe("insufficient");
    expect(x.reason).toBe("Only 18 minutes of trading in the sample; we need 120 minutes.");
  });
  it("does not count 300 trades merged from three unsaturated pools as saturated", () => {
    const merged = tradesFrom(repeat(300, (i) => ({ wallet: `w${i % 110}`, kind: "buy", volumeUsd: 10 + i, pool: `Pool${i % 3}` })), 18);
    expect(sig(snap({ trades: merged }), "sample_sufficiency").status).toBe("insufficient");
  });
  it("trusts the snapshot's saturated pool list when parsing dropped rows", () => {
    const x = sig(snap({ trades: trades(298, 110, 18), saturatedTradePools: ["PoolA"] }), "sample_sufficiency");
    expect(x.status).toBe("pass");
  });
  it("is still insufficient on too few wallets when saturated", () => {
    const x = sig(snap({ trades: trades(300, 90, 18) }), "sample_sufficiency");
    expect(x.status).toBe("insufficient");
    expect(x.reason).toBe("Only 90 wallets in the sample; we need 100 wallets.");
  });
  it("lists every shortfall", () =>
    expect(sig(snap({ trades: trades(150, 80, 30) }), "sample_sufficiency").reason).toBe(
      "Only 150 trades, 30 minutes of trading and 80 wallets in the sample; we need 200 trades, 120 minutes and 100 wallets.",
    ));
});

describe("exit_test", () => {
  const rt = (l1: number, l3: number) => snap({ roundTrips: roundTrips(l1 / 2, l1, l3) });

  it("attributes a CoinGecko honeypot flag and a quoted exit to both sources", () => {
    const x = sig(snap({ token: token({ isHoneypot: true }), roundTrips: roundTrips(1, 2, 3) }), "exit_test");
    expect(x.source).toBe("coingecko");
    expect(x.endpoint).toBe("/onchain/networks/solana/tokens/{token_address}/info; jupiter quote");
  });

  it("passes at exactly 5% and 10%", () => {
    const x = sig(rt(5, 10), "exit_test");
    expect(x.status).toBe("pass");
    expect(x.reason).toBe("Buying and selling $1,000 right back loses 5%; $3,000 loses 10% (limits 5% and 10%).");
    expect(x.value).toBe(5);
    expect(x.source).toBe("jupiter");
  });
  it("passes just below the limits", () => expectStatus(rt(4.9, 9.9), "exit_test", "pass"));
  it("cautions just above the 1x pass limit", () => expectStatus(rt(5.1, 9), "exit_test", "caution"));
  it("cautions just above the 3x limit", () => expectStatus(rt(4, 10.1), "exit_test", "caution"));
  it("cautions at exactly 15% at 1x", () => expectStatus(rt(15, 20), "exit_test", "caution"));
  it("cautions just below 15% at 1x", () => expectStatus(rt(14.9, 20), "exit_test", "caution"));
  it("fails just above 15% at 1x", () => expectStatus(rt(15.1, 20), "exit_test", "fail"));
  it("cautions when the 3x quote is missing", () => {
    const rts = roundTrips(1, 2, 3).filter((r) => r.multiplier !== 3);
    expectStatus(snap({ roundTrips: rts }), "exit_test", "caution");
  });
  it("fails with depth-limited reason when 1x sell exceeds pool depth", () => {
    const base = roundTrips(2, 0, 0, 10);
    const depthLimited = [
      base[0]!,
      { ...base[1]!, outUsd: null, lossPct: null, sellLimit: "exceeds_depth" as const, sellRoute: [] },
      { ...base[2]!, outUsd: null, lossPct: null, sellLimit: "exceeds_depth" as const, sellRoute: [] },
    ];
    const x = sig(snap({ roundTrips: depthLimited }), "exit_test", 10);
    expect(x.status).toBe("fail");
    expect(x.value).toBeNull();
    expect(x.source).toBe("jupiter");
    expect(x.reason).toBe("Jupiter cannot sell this size back into the current pool in one swap; smaller sells route.");
    expect(x.reason.toLowerCase()).not.toContain("honeypot");
  });
  it("cautions when 1x passes but 3x sell exceeds pool depth", () => {
    const base = roundTrips(1, 2, 0, 10);
    const rts = [
      base[0]!,
      base[1]!,
      { ...base[2]!, outUsd: null, lossPct: null, sellLimit: "exceeds_depth" as const, sellRoute: [] },
    ];
    const x = sig(snap({ roundTrips: rts }), "exit_test", 10);
    expect(x.status).toBe("caution");
    expect(x.value).toBe(2);
    expect(x.reason).toBe("Buying and selling $10 right back loses 2%; $30 cannot be sold back in one swap (limits 5% and 10%).");
    expect(x.reason).not.toContain("NaN");
  });
  it("is insufficient with no quotes", () => expectStatus(snap({ roundTrips: null }), "exit_test", "insufficient"));
});

describe("policy", () => {
  it("uses the plan thresholds", () => {
    expect(defaultPolicy.version).toBe("2026-12-13");
    expect(defaultPolicy.volumeConcentrationTop5Pct).toEqual({ pass: 40, fail: 70 });
    expect(defaultPolicy.exitLossPct1x).toEqual({ pass: 5, fail: 15 });
  });
});
