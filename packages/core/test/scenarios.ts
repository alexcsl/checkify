import type { Holder, MarketSnapshot, Pool, RoundTrip, TokenInfo, Trade } from "../src/types.ts";

export const NOW = "2026-12-03T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
export const MINT = "CheckMint1111111111111111111111111111111111";

export const isoAgo = (minutes: number): string => new Date(NOW_MS - minutes * 60_000).toISOString();
const cents = (x: number): number => Math.round(x * 100) / 100;

export function token(overrides: Partial<TokenInfo> = {}): TokenInfo {
  return {
    mint: MINT,
    symbol: "TEST",
    name: "Test Token",
    decimals: 6,
    createdAt: "2026-06-01T00:00:00.000Z",
    mintAuthority: null,
    freezeAuthority: null,
    isToken2022: false,
    extensions: [],
    gtScore: 70,
    top10HolderPct: 40,
    holderCount: 12_000,
    ...overrides,
  };
}

export function pool(address: string, overrides: Partial<Pool> = {}): Pool {
  return {
    address,
    dex: "raydium",
    priceUsd: 1,
    reserveUsd: 1_000_000,
    volume24hUsd: 3_000_000,
    createdAt: "2026-09-01T00:00:00.000Z",
    ...overrides,
  };
}

export function roundTrips(loss05: number, loss1: number, loss3: number, sizeUsd = 1000): RoundTrip[] {
  return ([[0.5, loss05], [1, loss1], [3, loss3]] as const).map(([multiplier, lossPct]) => {
    const inUsd = sizeUsd * multiplier;
    return {
      multiplier,
      inUsd,
      outUsd: cents(inUsd * (1 - lossPct / 100)),
      lossPct,
      buyRoute: ["raydium"],
      sellRoute: ["raydium"],
      quotedAt: NOW,
    };
  });
}

export interface TradeSpec {
  wallet: string;
  kind: "buy" | "sell";
  volumeUsd: number;
  pool?: string;
}

export function tradesFrom(specs: TradeSpec[], spanMinutes = 360): Trade[] {
  const n = specs.length;
  return specs.map((s, k) => ({
    pool: s.pool ?? "PoolA",
    wallet: s.wallet,
    kind: s.kind,
    volumeUsd: s.volumeUsd,
    blockTime: isoAgo(n > 1 ? spanMinutes - (k * spanMinutes) / (n - 1) : 0),
    anomalous: false,
  }));
}

function organicSpecs(n: number, wallets: number, startUsd: number, step: number, pools: string[]): TradeSpec[] {
  return Array.from({ length: n }, (_, k): TradeSpec => {
    const w = k % wallets;
    return {
      wallet: `w${String(w).padStart(4, "0")}`,
      kind: w % 2 === 0 ? "buy" : "sell",
      volumeUsd: cents(startUsd * step ** k),
      pool: pools[k % pools.length],
    };
  });
}

function holders(poolPct: number, nonPoolPct: number[]): Holder[] {
  return [
    { address: "PoolA", pct: poolPct, isPool: true },
    ...nonPoolPct.map((pct, i) => ({ address: `holder${i}`, pct, isPool: false })),
  ];
}

export interface Scenario {
  name: string;
  sizeUsd: number;
  build: () => MarketSnapshot;
}

export function healthyA(): MarketSnapshot {
  return {
    mint: MINT,
    fetchedAt: NOW,
    token: token(),
    pools: [pool("PoolA"), pool("PoolB", { dex: "orca", priceUsd: 1.005, reserveUsd: 400_000, volume24hUsd: 1_000_000 })],
    trades: tradesFrom(organicSpecs(500, 250, 20, 1.013, ["PoolA", "PoolB"]), 360),
    topTraders: null,
    topHolders: holders(20, Array.from({ length: 15 }, () => 3)),
    roundTrips: roundTrips(0.8, 1.2, 3.5),
  };
}

export function healthyB(): MarketSnapshot {
  return {
    mint: MINT,
    fetchedAt: NOW,
    token: token({ createdAt: "2026-03-15T00:00:00.000Z", top10HolderPct: 70 }),
    pools: [pool("PoolA", { dex: "meteora", priceUsd: 0.042, reserveUsd: 300_000, volume24hUsd: 900_000 })],
    trades: tradesFrom(organicSpecs(260, 120, 15, 1.02, ["PoolA"]), 180),
    topTraders: null,
    topHolders: holders(30, Array.from({ length: 12 }, () => 4.5)),
    roundTrips: roundTrips(1.1, 2, 6, 2000),
  };
}

function withExtraTrades(base: MarketSnapshot, extra: TradeSpec[]): MarketSnapshot {
  const organic: TradeSpec[] = (base.trades ?? []).map((t) => ({ wallet: t.wallet, kind: t.kind, volumeUsd: t.volumeUsd, pool: t.pool }));
  const merged: TradeSpec[] = [];
  const total = organic.length + extra.length;
  let i = 0;
  let j = 0;
  for (let k = 0; k < total; k++) {
    const takeExtra = j < extra.length && (i >= organic.length || (k * extra.length) / total >= j);
    const next = takeExtra ? extra[j++] : organic[i++];
    if (next) merged.push(next);
  }
  return { ...base, trades: tradesFrom(merged, 360) };
}

function washRingSpecs(poolAddr: string): TradeSpec[] {
  return Array.from({ length: 300 }, (_, k): TradeSpec => ({
    wallet: `ring${k % 5}`,
    kind: Math.floor(k / 5) % 2 === 0 ? "buy" : "sell",
    volumeUsd: cents(8000 + k * 17),
    pool: poolAddr,
  }));
}

export const healthyScenarios: Scenario[] = [
  { name: "healthy baseline: two deep pools", sizeUsd: 1000, build: healthyA },
  { name: "healthy baseline: single pool", sizeUsd: 2000, build: healthyB },
];

export const adversarialScenarios: Scenario[] = [
  {
    name: "wash ring of 5 wallets",
    sizeUsd: 1000,
    build: () => withExtraTrades(healthyA(), washRingSpecs("PoolA")),
  },
  {
    name: "round-trip farm across 40 wallets",
    sizeUsd: 1000,
    build: () => {
      const farm: TradeSpec[] = [];
      for (let i = 0; i < 40; i++) {
        for (let j = 0; j < 5; j++) {
          const size = 2000 + (i * 10 + j) * 11;
          farm.push({ wallet: `farm${i}`, kind: "buy", volumeUsd: size });
          farm.push({ wallet: `farm${i}`, kind: "sell", volumeUsd: cents(size * 0.995) });
        }
      }
      return withExtraTrades(healthyA(), farm);
    },
  },
  {
    name: "uniform-size bot",
    sizeUsd: 1000,
    build: () =>
      withExtraTrades(
        healthyA(),
        Array.from({ length: 600 }, (_, k) => ({ wallet: `bot${k % 100}`, kind: "buy" as const, volumeUsd: 250 })),
      ),
  },
  {
    name: "spoofed pool price",
    sizeUsd: 1000,
    build: () => {
      const s = healthyA();
      return { ...s, pools: [s.pools[0]!, { ...s.pools[1]!, priceUsd: 1.25 }] };
    },
  },
  {
    name: "thin pool behind huge volume",
    sizeUsd: 1000,
    build: () => ({ ...healthyA(), pools: [pool("PoolA", { reserveUsd: 60_000, volume24hUsd: 5_000_000 })] }),
  },
  {
    name: "Token-2022 transfer fee",
    sizeUsd: 1000,
    build: () => ({ ...healthyA(), token: token({ isToken2022: true, extensions: ["transferFeeConfig"] }) }),
  },
  {
    name: "freeze authority active",
    sizeUsd: 1000,
    build: () => ({ ...healthyA(), token: token({ freezeAuthority: "FrzAuth111111111111111111111111111111111111" }) }),
  },
  {
    name: "only 30 trades",
    sizeUsd: 1000,
    build: () => {
      const s = healthyA();
      return { ...s, trades: (s.trades ?? []).slice(0, 30) };
    },
  },
  {
    name: "pool created 20 minutes ago",
    sizeUsd: 1000,
    build: () => {
      const s = healthyA();
      return {
        ...s,
        token: token({ createdAt: isoAgo(25) }),
        pools: s.pools.map((p) => ({ ...p, createdAt: isoAgo(20) })),
      };
    },
  },
  {
    name: "one healthy pool plus one manipulated pool",
    sizeUsd: 1000,
    build: () => {
      const s = withExtraTrades(healthyA(), washRingSpecs("PoolB"));
      return {
        ...s,
        pools: [pool("PoolA"), pool("PoolB", { dex: "pumpswap", priceUsd: 1.08, reserveUsd: 20_000, volume24hUsd: 4_000_000 })],
      };
    },
  },
];
