import { describe, expect, it } from "vitest";
import { defaultPolicy, score } from "../src/index.ts";
import type { Holder, MarketSnapshot, Signal, SignalId, Status } from "../src/types.ts";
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
  const trades = (half: number, other: number) =>
    tradesFrom([
      { wallet: "rt", kind: "buy", volumeUsd: half },
      { wallet: "rt", kind: "sell", volumeUsd: half },
      { wallet: "f", kind: "buy", volumeUsd: other },
    ]);

  it("passes at exactly 10%", () => {
    const s = sig(snap({ trades: trades(50, 900) }), "round_trip_wallets");
    expect(s.status).toBe("pass");
    expect(s.value).toBe(10);
  });
  it("passes just below 10%", () => expectStatus(snap({ trades: trades(50, 901) }), "round_trip_wallets", "pass"));
  it("cautions just above 10%", () => expectStatus(snap({ trades: trades(50, 899) }), "round_trip_wallets", "caution"));
  it("cautions at exactly 30%", () => expectStatus(snap({ trades: trades(150, 700) }), "round_trip_wallets", "caution"));
  it("cautions just below 30%", () => expectStatus(snap({ trades: trades(150, 701) }), "round_trip_wallets", "caution"));
  it("caps at caution just above 30% because it is context only", () => expectStatus(snap({ trades: trades(150, 699) }), "round_trip_wallets", "caution"));
  it("uses only the smaller side of each wallet", () => {
    const s = sig(
      snap({
        trades: tradesFrom([
          { wallet: "a", kind: "buy", volumeUsd: 400 },
          { wallet: "a", kind: "sell", volumeUsd: 100 },
          { wallet: "b", kind: "buy", volumeUsd: 500 },
        ]),
      }),
      "round_trip_wallets",
    );
    expect(s.value).toBe(20);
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
  it("groups sizes within 1% and splits sizes further apart", () => {
    const near = tradesFrom([100, 100.9, 300, 600].map((v, i) => ({ wallet: `w${i}`, kind: "buy", volumeUsd: v })));
    const far = tradesFrom([100, 101.5, 300, 600].map((v, i) => ({ wallet: `w${i}`, kind: "buy", volumeUsd: v })));
    expect(sig(snap({ trades: near }), "size_uniformity").value).toBe(50);
    expect(sig(snap({ trades: far }), "size_uniformity").value).toBe(25);
  });
  it("ignores trades under $1", () => {
    const t = tradesFrom([
      ...repeat(50, (i) => ({ wallet: `dust${i}`, kind: "buy", volumeUsd: 0.5 })),
      ...[10, 20, 40, 80].map((v, i): TradeSpec => ({ wallet: `w${i}`, kind: "buy", volumeUsd: v })),
    ]);
    expect(sig(snap({ trades: t }), "size_uniformity").value).toBe(25);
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
  it("passes with null value for a single pool over $1,000", () => {
    const s = sig(snap({ pools: pools(150, 999) }), "pool_divergence");
    expect(s.status).toBe("pass");
    expect(s.value).toBeNull();
    expect(s.reason).toContain("single pool");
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
  it("still fails on token info fallback above 80%", () =>
    expectStatus(snap({ topHolders: null, token: token({ top10HolderPct: 85 }) }), "holder_concentration", "fail"));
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
});

describe("exit_test", () => {
  const rt = (l1: number, l3: number) => snap({ roundTrips: roundTrips(l1 / 2, l1, l3) });

  it("passes at exactly 5% and 10%", () => {
    const x = sig(rt(5, 10), "exit_test");
    expect(x.status).toBe("pass");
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
  it("is insufficient with no quotes", () => expectStatus(snap({ roundTrips: null }), "exit_test", "insufficient"));
});

describe("policy", () => {
  it("uses the plan thresholds", () => {
    expect(defaultPolicy.version).toBe("2026-12-03");
    expect(defaultPolicy.volumeConcentrationTop5Pct).toEqual({ pass: 40, fail: 70 });
    expect(defaultPolicy.exitLossPct1x).toEqual({ pass: 5, fail: 15 });
  });
});
