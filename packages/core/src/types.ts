export type SignalId =
  | "volume_concentration"
  | "round_trip_wallets"
  | "size_uniformity"
  | "turnover"
  | "pool_divergence"
  | "holder_concentration"
  | "authorities"
  | "liquidity_age"
  | "sample_sufficiency"
  | "exit_test"
  | "launch_bundle";

export type Status = "pass" | "caution" | "fail" | "insufficient";
export type Verdict = "holds" | "caution" | "fails" | "insufficient";
export type Confidence = "low" | "medium" | "high";
export type Source = "coingecko" | "jupiter" | "solana_rpc";

export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  createdAt: string | null;
  mintAuthority: string | null | "unknown";
  freezeAuthority: string | null | "unknown";
  isToken2022: boolean;
  extensions: string[];
  gtScore: number | null;
  top10HolderPct: number | null;
  holderCount: number | null;
  coingeckoId?: string | null;
  rwaAssetType?: string | null;
  /** Where the tokenized-asset type came from: CoinGecko's RWA list, or the known issuer authorities read over RPC. */
  rwaSource?: "coingecko" | "solana_rpc";
  developerAddress?: string | null;
  developerHoldingPct?: number | null;
  holderDistribution?: HolderBucket[] | null;
  launchpad?: LaunchpadInfo | null;
  isHoneypot?: boolean | "unknown" | null;
  gtScoreDetails?: GtScoreDetails | null;
}

export interface HolderBucket {
  bucket: string;
  pct: number;
}

export interface LaunchpadInfo {
  graduationPct: number | null;
  completed: boolean | null;
  completedAt: string | null;
  migratedPoolAddress: string | null;
}

export interface GtScoreDetails {
  pool: number | null;
  transaction: number | null;
  creation: number | null;
  info: number | null;
  holders: number | null;
}

export interface InsiderInfo {
  developerAddress: string | null;
  developerHoldingPct: number | null;
  holderCount: number | null;
  holderDistribution: HolderBucket[] | null;
  launchpad: LaunchpadInfo | null;
  isHoneypot: boolean | "unknown" | null;
  gtScore: number | null;
  gtScoreDetails: GtScoreDetails | null;
  endpoint: string;
}

export interface Pool {
  address: string;
  dex: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  createdAt: string | null;
}

export interface Trade {
  pool: string;
  wallet: string;
  kind: "buy" | "sell";
  volumeUsd: number;
  blockTime: string;
  anomalous: boolean;
}

export interface TraderStat {
  wallet: string;
  buyUsd: number;
  sellUsd: number;
}

export interface Holder {
  address: string;
  pct: number;
  /** null when the holder's account owner could not be read, so it may be a pool account. */
  isPool: boolean | null;
}

export interface RoundTrip {
  multiplier: 0.5 | 1 | 3;
  inUsd: number;
  outUsd: number | null;
  lossPct: number | null;
  sellLimit?: "exceeds_depth";
  buyRoute: string[];
  sellRoute: string[];
  quotedAt: string;
}

export interface MarketSnapshot {
  mint: string;
  fetchedAt: string;
  token: TokenInfo | null;
  pools: Pool[];
  trades: Trade[] | null;
  topTraders: TraderStat[] | null;
  topHolders: Holder[] | null;
  roundTrips: RoundTrip[] | null;
  /** Pools whose trades page came back at the API row limit, so their sample was cut by the cap. */
  saturatedTradePools?: string[];
}

export interface Signal {
  id: SignalId;
  status: Status;
  value: number | null;
  threshold: string;
  reason: string;
  source: Source;
  endpoint: string;
}

export interface Sample {
  trades: number;
  spanMinutes: number;
  wallets: number;
  /** True when at least one pool's trade sample hit the API cap, so a short span means heavy trading. */
  saturated?: boolean;
}

export interface CheckResult {
  mint: string;
  sizeUsd: number;
  verdict: Verdict;
  confidence: Confidence;
  roundTrips: RoundTrip[] | null;
  signals: Signal[];
  sample: Sample;
  asOf: string;
  engineVersion: string;
  policyVersion: string;
  insider?: InsiderInfo | null;
}

export interface Band {
  pass: number;
  fail: number;
}

export interface Policy {
  version: string;
  volumeConcentrationTop5Pct: Band;
  roundTripVolumePct: Band;
  sizeClusterPct: Band;
  turnoverRatio: Band;
  poolDivergencePct: Band;
  holderTop10Pct: Band;
  minReserveUsd: number;
  minReserveSizeMultiple: number;
  failReserveSizeMultiple: number;
  minAgeHours: number;
  minVerdictAgeHours: number;
  minTrades: number;
  minSpanMinutes: number;
  minWallets: number;
  exitLossPct1x: Band;
  exitLossPct3x: number;
  launchBundleBuyPct: Band;
  launchBundleMaxPoolAgeHours: number;
  contextOnlySignals: SignalId[];
  divergenceMinPoolShare: number;
  divergenceExcludedDexes: string[];
}

export interface DataDeps {
  cgKey: string;
  jupKey?: string;
  rpcUrl: string;
  rpcFallbackUrl?: string;
  mode: "live" | "record" | "replay";
  fixtureDir?: string;
  fetch?: typeof fetch;
}

export type ScoreFn = (snapshot: MarketSnapshot, sizeUsd: number, policy?: Policy) => CheckResult;
/** Round trips at 0.5x, 1x and 3x plus the AMM accounts their routes touched (used to tell pools from holders). */
export interface RoundTripSet {
  roundTrips: RoundTrip[] | null;
  ammKeys: string[];
}

export type FetchRoundTripsFn = (mint: string, sizeUsd: number, deps: DataDeps) => Promise<RoundTripSet>;
export type FetchSnapshotFn = (mint: string, sizeUsd: number, deps: DataDeps, pre?: { trips?: RoundTripSet }) => Promise<MarketSnapshot>;
