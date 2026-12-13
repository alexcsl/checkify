import type { Band, InsiderInfo, MarketSnapshot, Policy, Sample, Signal, SignalId, Source, Status, Trade } from "./types.ts";

export const ENDPOINTS = {
  trades: "/onchain/networks/solana/pools/{pool_address}/trades",
  topTraders: "/onchain/networks/solana/tokens/{token_address}/top_traders",
  pools: "/onchain/networks/solana/tokens/{token_address}/pools",
  tokenInfo: "/onchain/networks/solana/tokens/{token_address}/info",
  topHolders: "/onchain/networks/solana/tokens/{token_address}/top_holders",
  jupiterQuote: "jupiter quote",
  rpcAccount: "solana rpc getAccountInfo",
} as const;

export const SIZE_BUCKET_TOLERANCE = 0.01;
export const MIN_SIZE_USD = 1;
export const MIN_POOL_RESERVE_USD = 1000;
export const MIN_SIZE_SAMPLE = 50;
export const MIN_WASH_SAMPLE = 20;
export const MIN_WASH_TRADES_PER_WALLET = 4;
export const DEEP_MARKET_RESERVE_USD = 250_000;
export const DEEP_MARKET_LOSS_PCT = 1;
export const WASH_NET_TOLERANCE = 0.2;
export const MIN_POOL_VOLUME_SHARE = 0.01;
export const DIVERGENCE_FAIL_MIN_SHARE = 0.1;
export const BUNDLE_SIZE_TOLERANCE = 0.1;
export const BUNDLE_MIN_WALLETS = 3;
export const BUNDLE_LAUNCH_GAP_MINUTES = 5;
export const BUNDLE_WINDOW_MINUTES = 30;
export const MIN_BUNDLE_BUYS = 5;
export const TRADE_PAGE_LIMIT = 300;

export function band(value: number, b: Band): Status {
  if (value <= b.pass) return "pass";
  if (value > b.fail) return "fail";
  return "caution";
}

export const round1 = (x: number): number => Math.round(x * 10) / 10;
const pct = (x: number): string => `${round1(x)}%`;
const usd = (x: number): string => "$" + String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const bandText = (b: Band, unit: string): string => `pass <= ${b.pass}${unit}, fail > ${b.fail}${unit}`;
const short = (addr: string): string => (addr.length > 10 ? `${addr.slice(0, 4)}...${addr.slice(-4)}` : addr);

function make(
  id: SignalId,
  status: Status,
  value: number | null,
  threshold: string,
  reason: string,
  source: Source,
  endpoint: string,
): Signal {
  return { id, status, value, threshold, reason, source, endpoint };
}

interface WalletFlow {
  wallet: string;
  buyUsd: number;
  sellUsd: number;
}

interface Flows {
  flows: WalletFlow[];
  total: number;
  fromTrades: boolean;
}

function walletFlows(s: MarketSnapshot): Flows | null {
  let flows: WalletFlow[];
  let fromTrades: boolean;
  if (s.trades && s.trades.length > 0) {
    const byWallet = new Map<string, WalletFlow>();
    for (const t of s.trades) {
      const f = byWallet.get(t.wallet) ?? { wallet: t.wallet, buyUsd: 0, sellUsd: 0 };
      if (t.kind === "buy") f.buyUsd += t.volumeUsd;
      else f.sellUsd += t.volumeUsd;
      byWallet.set(t.wallet, f);
    }
    flows = [...byWallet.values()];
    fromTrades = true;
  } else if (s.topTraders && s.topTraders.length > 0) {
    flows = s.topTraders.map((t) => ({ wallet: t.wallet, buyUsd: t.buyUsd, sellUsd: t.sellUsd }));
    fromTrades = false;
  } else {
    return null;
  }
  flows.sort((a, b) => b.buyUsd + b.sellUsd - (a.buyUsd + a.sellUsd) || (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0));
  const total = flows.reduce((sum, f) => sum + f.buyUsd + f.sellUsd, 0);
  if (total <= 0) return null;
  return { flows, total, fromTrades };
}

function volumeConcentration(s: MarketSnapshot, p: Policy): Signal {
  const b = p.volumeConcentrationTop5Pct;
  const threshold = bandText(b, "%");
  const data = walletFlows(s);
  if (!data) {
    return make("volume_concentration", "insufficient", null, threshold,
      "No trades or top-trader data were available to measure volume concentration.", "coingecko", ENDPOINTS.trades);
  }
  const top = data.flows.slice(0, 5).reduce((sum, f) => sum + f.buyUsd + f.sellUsd, 0);
  const v = (top * 100) / data.total;
  const scope = data.fromTrades
    ? `sampled volume across ${data.flows.length} wallets`
    : `volume among ${data.flows.length} listed top traders`;
  return make("volume_concentration", band(v, b), round1(v), threshold,
    `Top 5 wallets produced ${pct(v)} of ${scope} (limit ${b.pass}%).`,
    "coingecko", data.fromTrades ? ENDPOINTS.trades : ENDPOINTS.topTraders);
}

function roundTripWallets(s: MarketSnapshot, p: Policy): Signal {
  const b = p.roundTripVolumePct;
  const threshold = bandText(b, "%");
  const trades = s.trades ?? [];
  const total = trades.reduce((sum, t) => sum + t.volumeUsd, 0);
  if (trades.length < MIN_WASH_SAMPLE || total <= 0) {
    return make("round_trip_wallets", "insufficient", null, threshold,
      `Fewer than ${MIN_WASH_SAMPLE} sampled trades were available to measure wash-style round trips.`, "coingecko", ENDPOINTS.trades);
  }
  const byWallet = new Map<string, Trade[]>();
  for (const t of trades) {
    const list = byWallet.get(t.wallet);
    if (list) list.push(t);
    else byWallet.set(t.wallet, [t]);
  }
  let wash = 0;
  let wallets = 0;
  for (const xs of byWallet.values()) {
    if (new Set(xs.map((x) => x.pool)).size !== 1) continue;
    const kindsAt = new Map<string, Set<string>>();
    for (const x of xs) {
      const k = kindsAt.get(x.blockTime) ?? new Set<string>();
      k.add(x.kind);
      kindsAt.set(x.blockTime, k);
    }
    const kept = xs.filter((x) => (kindsAt.get(x.blockTime)?.size ?? 0) < 2);
    if (kept.length < MIN_WASH_TRADES_PER_WALLET) continue;
    const buy = kept.filter((x) => x.kind === "buy").reduce((sum, x) => sum + x.volumeUsd, 0);
    const sell = kept.filter((x) => x.kind === "sell").reduce((sum, x) => sum + x.volumeUsd, 0);
    if (Math.abs(buy - sell) > WASH_NET_TOLERANCE * (buy + sell)) continue;
    wash += buy + sell;
    wallets++;
  }
  const v = (wash * 100) / total;
  const raw = band(v, b);
  const reserve = s.pools.reduce((sum, pl) => sum + pl.reserveUsd, 0);
  const threeLoss = s.roundTrips?.find((r) => r.multiplier === 3)?.lossPct ?? null;
  let status: Status = raw;
  let note = "";
  if (reserve >= DEEP_MARKET_RESERVE_USD && threeLoss !== null && threeLoss <= DEEP_MARKET_LOSS_PCT) {
    if (raw === "caution") {
      status = "pass";
      note = ` Pools hold ${usd(reserve)} and a 3x round trip loses ${pct(threeLoss)}, deep enough that this level reads as market making, so it passes.`;
    } else if (raw === "fail") {
      status = "caution";
      note = ` Pools hold ${usd(reserve)} and a 3x round trip loses ${pct(threeLoss)}, deep enough that this may be market making rather than wash trading, so it is capped at Caution.`;
    }
  }
  return make("round_trip_wallets", status, round1(v), threshold,
    `${wallets} single-pool wallet${wallets === 1 ? "" : "s"} trading back and forth with near-zero net position produced ${pct(v)} of sampled volume (limit ${b.pass}%). Cross-pool arbitrage and same-second sandwich trades are excluded.${note}`,
    "coingecko", ENDPOINTS.trades);
}

function sizeUniformity(s: MarketSnapshot, p: Policy): Signal {
  const b = p.sizeClusterPct;
  const threshold = bandText(b, "% of trades in one size bucket");
  const sizes = (s.trades ?? []).map((t) => t.volumeUsd).filter((v) => v >= MIN_SIZE_USD).sort((x, y) => x - y);
  if (sizes.length < MIN_SIZE_SAMPLE) {
    return make("size_uniformity", "insufficient", null, threshold,
      `Only ${sizes.length} trades of at least ${usd(MIN_SIZE_USD)} were available; ${MIN_SIZE_SAMPLE} are needed to check trade-size uniformity.`, "coingecko", ENDPOINTS.trades);
  }
  let best = 0;
  let bestAnchor = sizes[0] ?? 0;
  let j = 0;
  for (let i = 0; i < sizes.length; i++) {
    const anchor = sizes[i]!;
    const limit = anchor * (1 + SIZE_BUCKET_TOLERANCE);
    while (j < sizes.length && sizes[j]! <= limit) j++;
    if (j - i > best) {
      best = j - i;
      bestAnchor = anchor;
    }
  }
  const v = (best * 100) / sizes.length;
  return make("size_uniformity", band(v, b), round1(v), threshold,
    `${best} of ${sizes.length} sampled trades (${pct(v)}) fall in one size bucket near ${usd(bestAnchor)} (limit ${b.pass}%).`,
    "coingecko", ENDPOINTS.trades);
}

const DRAINED_RESERVE_USD = 1;

function turnover(s: MarketSnapshot, p: Policy): Signal {
  const b = p.turnoverRatio;
  const threshold = bandText(b, "x");
  const reserve = s.pools.reduce((sum, pl) => sum + pl.reserveUsd, 0);
  const volume = s.pools.reduce((sum, pl) => sum + pl.volume24hUsd, 0);
  if (s.pools.length === 0 || reserve <= 0) {
    return make("turnover", "insufficient", null, threshold,
      "No pool reserves were available to compare against 24h volume.", "coingecko", ENDPOINTS.pools);
  }
  if (reserve < DRAINED_RESERVE_USD) {
    return make("turnover", "insufficient", null, threshold,
      `Pools hold under ${usd(DRAINED_RESERVE_USD)} in reserves, so 24h volume of ${usd(volume)} cannot be compared to them. The pool looks drained.`,
      "coingecko", ENDPOINTS.pools);
  }
  const v = volume / reserve;
  return make("turnover", band(v, b), round1(v), threshold,
    `24h volume of ${usd(volume)} is ${round1(v)}x total pool reserves of ${usd(reserve)} (limit ${b.pass}x).`,
    "coingecko", ENDPOINTS.pools);
}

function poolDivergence(s: MarketSnapshot, p: Policy): Signal {
  const b = p.poolDivergencePct;
  const threshold = bandText(b, "%");
  const totalReserve = s.pools.reduce((sum, pl) => sum + pl.reserveUsd, 0);
  const minReserve = Math.max(MIN_POOL_RESERVE_USD, totalReserve * p.divergenceMinPoolShare);
  const totalVolume = s.pools.reduce((sum, pl) => sum + pl.volume24hUsd, 0);
  const pools = s.pools
    .filter((pl) => pl.reserveUsd >= minReserve && pl.volume24hUsd >= totalVolume * MIN_POOL_VOLUME_SHARE && pl.volume24hUsd > 0 && pl.priceUsd > 0 && !p.divergenceExcludedDexes.includes(pl.dex))
    .sort((x, y) => x.priceUsd - y.priceUsd || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0));
  if (pools.length < 2) {
    return make("pool_divergence", "pass", null, threshold,
      `${pools.length === 0 ? "No" : "Only one"} pool has at least ${usd(minReserve)} in reserves and recent volume (single pool), so there is no cross-pool price to compare.`,
      "coingecko", ENDPOINTS.pools);
  }
  const half = pools.reduce((sum, pl) => sum + pl.reserveUsd, 0) / 2;
  let cum = 0;
  let median = pools[pools.length - 1]?.priceUsd ?? 0;
  for (const pl of pools) {
    cum += pl.reserveUsd;
    if (cum >= half) {
      median = pl.priceUsd;
      break;
    }
  }
  let worst = pools[0]!;
  let v = -1;
  const off = (pl: { priceUsd: number }) => (Math.abs(pl.priceUsd - median) * 100) / median;
  for (const pl of pools) {
    const d = off(pl);
    if (d > v) {
      v = d;
      worst = pl;
    }
  }
  const raw = band(v, b);
  const diverging = pools.filter((pl) => off(pl) > b.fail);
  const reserveShare = diverging.reduce((sum, pl) => sum + pl.reserveUsd, 0) / (half * 2);
  const volumeTotal = pools.reduce((sum, pl) => sum + pl.volume24hUsd, 0);
  const volumeShare = volumeTotal > 0 ? diverging.reduce((sum, pl) => sum + pl.volume24hUsd, 0) / volumeTotal : 0;
  const share = Math.max(reserveShare, volumeShare);
  const capped = raw === "fail" && share < DIVERGENCE_FAIL_MIN_SHARE;
  return make("pool_divergence", capped ? "caution" : raw, round1(v), threshold,
    `Pool ${short(worst.address)} on ${worst.dex} is priced ${pct(v)} away from the reserve-weighted median across ${pools.length} pools (limit ${b.pass}%).${capped ? ` Pools this far off hold ${pct(share * 100)} of compared reserves and volume, under ${DIVERGENCE_FAIL_MIN_SHARE * 100}%, so this reads as a small stale pool and is capped at Caution.` : ""}`,
    "coingecko", ENDPOINTS.pools);
}

function holderConcentration(s: MarketSnapshot, p: Policy): Signal {
  const b = p.holderTop10Pct;
  const threshold = bandText(b, "% held by top 10");
  const rwa = s.token?.rwaAssetType ?? null;
  const dev = s.token?.developerHoldingPct;
  const devNote = dev != null
    ? ` The developer wallet holds ${pct(dev)} of supply per CoinGecko token info; shown as context, it does not change this status.`
    : "";
  const rwaNote = (capped: boolean) =>
    capped
      ? ` CoinGecko lists this token as a tokenized ${rwa}; issuer and custodian omnibus accounts commonly hold large shares of regulated tokenized assets, so concentration is capped at Caution.`
      : "";
  const holders = (s.topHolders ?? [])
    .filter((h) => h.isPool !== true)
    .sort((x, y) => y.pct - x.pct || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0));
  if (holders.length > 0) {
    const top = holders.slice(0, 10);
    const unread = top.some((h) => h.isPool === null);
    const v = top.reduce((sum, h) => sum + h.pct, 0);
    const raw = band(v, b);
    if (unread && raw !== "pass") {
      return make("holder_concentration", "insufficient", round1(v), threshold,
        `Holder account owners could not be read, so pool accounts could not be separated from holders. Counting every unidentified account as a holder gives ${pct(v)} for the top 10, which may include pool vaults (limit ${b.pass}%).${devNote}`,
        "coingecko", ENDPOINTS.topHolders);
    }
    if (unread) {
      return make("holder_concentration", "pass", round1(v), threshold,
        `Top ${top.length} holders own ${pct(v)} of supply even when every account whose owner could not be read is counted as a holder (limit ${b.pass}%).${devNote}`,
        "coingecko", ENDPOINTS.topHolders);
    }
    const capped = rwa !== null && raw === "fail";
    return make("holder_concentration", capped ? "caution" : raw, round1(v), threshold,
      `Top ${top.length} non-pool holders own ${pct(v)} of supply (limit ${b.pass}%).${rwaNote(capped)}${devNote}`,
      "coingecko", ENDPOINTS.topHolders);
  }
  const fallback = s.token?.top10HolderPct;
  if (fallback != null) {
    const raw = band(fallback, b);
    if (raw === "pass") {
      return make("holder_concentration", "caution", round1(fallback), threshold,
        `Top 10 holders own ${pct(fallback)} of supply per token info, which may include pool accounts, so this cannot fully pass (limit ${b.pass}%).${devNote}`,
        "coingecko", ENDPOINTS.tokenInfo);
    }
    return make("holder_concentration", "insufficient", round1(fallback), threshold,
      `Top holder details were unavailable, so pool accounts could not be separated from holders. Token info reports ${pct(fallback)} for the top 10, which may include pool vaults (limit ${b.pass}%).${devNote}`,
      "coingecko", ENDPOINTS.tokenInfo);
  }
  return make("holder_concentration", "insufficient", null, threshold,
    `No holder distribution data were available.${devNote}`, "coingecko", ENDPOINTS.topHolders);
}

const normalizeExt = (e: string): string => e.toLowerCase().replace(/[^a-z]/g, "");

const HARMLESS_EXTENSIONS = new Set([
  "metadatapointer", "tokenmetadata", "grouppointer", "tokengroup", "groupmemberpointer", "tokengroupmember",
  "immutableowner", "interestbearingconfig", "scaleduiamountconfig",
]);
const CAUTION_EXTENSIONS: Record<string, string> = {
  transferfeeconfig: "Token-2022 transfer fee extension is set",
  transferhook: "Token-2022 transfer hook extension is set",
  mintcloseauthority: "Token-2022 mint close authority is set",
  confidentialtransfermint: "Token-2022 confidential transfers are enabled",
};
const FAIL_EXTENSIONS: Record<string, string> = {
  permanentdelegate: "a permanent delegate can move or burn any holder's tokens",
  nontransferable: "the token is non-transferable",
  pausable: "the issuer can pause all transfers",
  pausableconfig: "the issuer can pause all transfers",
  defaultaccountstate: "new token accounts can start frozen",
};

function authorities(s: MarketSnapshot): Signal {
  const threshold = "mint and freeze revoked, only known-harmless extensions; fail if freeze active or a permanent delegate, pause, non-transferable or default-frozen extension is set";
  const t = s.token;
  if (!t) {
    return make("authorities", "insufficient", null, threshold,
      "Mint account data were unavailable, so authorities and extensions could not be checked.", "solana_rpc", ENDPOINTS.rpcAccount);
  }
  const exts = t.extensions.map(normalizeExt);
  if (t.rwaAssetType) {
    if (exts.includes("nontransferable")) {
      return make("authorities", "fail", 1, threshold,
        `Token-2022 extension risk: ${FAIL_EXTENSIONS.nontransferable}.`, "solana_rpc", ENDPOINTS.rpcAccount);
    }
    const controls: string[] = [];
    if (typeof t.freezeAuthority === "string" && t.freezeAuthority !== "unknown") controls.push("freeze accounts");
    if (exts.includes("permanentdelegate")) controls.push("move or burn holder tokens");
    if (exts.includes("pausable") || exts.includes("pausableconfig")) controls.push("pause transfers");
    if (exts.includes("defaultaccountstate")) controls.push("start new accounts frozen");
    const extraIssues: string[] = [];
    for (const e of exts) {
      if (e in CAUTION_EXTENSIONS) extraIssues.push(CAUTION_EXTENSIONS[e]!);
      else if (!HARMLESS_EXTENSIONS.has(e) && !(e in FAIL_EXTENSIONS)) {
        extraIssues.push(`unrecognised Token-2022 extension "${e}" is set`);
      }
    }
    const extraText = extraIssues.length > 0 ? ` Additional extension warnings: ${extraIssues.join("; ")}.` : "";
    if (controls.length > 0) {
      return make("authorities", "caution", controls.length + extraIssues.length, threshold,
        `CoinGecko lists this token as a tokenized ${t.rwaAssetType}. Its issuer can ${controls.join(", ")}, which is standard for regulated tokenized assets but means the issuer, not the market, has final control.${extraText}`,
        "coingecko", "/rwas/list");
    }
    if (t.mintAuthority === "unknown" || t.freezeAuthority === "unknown") {
      return make("authorities", "caution", 1 + extraIssues.length, threshold,
        `CoinGecko lists this token as a tokenized ${t.rwaAssetType}. Its on-chain mint authorities could not be read right now, so issuer controls could not be verified.${extraText}`,
        "coingecko", "/rwas/list");
    }
  }
  if (typeof t.freezeAuthority === "string" && t.freezeAuthority !== "unknown") {
    return make("authorities", "fail", 1, threshold,
      `Freeze authority ${short(t.freezeAuthority)} is active, so holder accounts can be frozen.`, "solana_rpc", ENDPOINTS.rpcAccount);
  }
  const failing = exts.filter((e) => e in FAIL_EXTENSIONS).map((e) => FAIL_EXTENSIONS[e]);
  if (failing.length > 0) {
    return make("authorities", "fail", failing.length, threshold,
      `Token-2022 extension risk: ${failing.join("; ")}.`, "solana_rpc", ENDPOINTS.rpcAccount);
  }
  const issues: string[] = [];
  if (t.mintAuthority === "unknown") issues.push("mint authority could not be read");
  else if (typeof t.mintAuthority === "string") issues.push(`mint authority ${short(t.mintAuthority)} is active`);
  if (t.freezeAuthority === "unknown") issues.push("freeze authority could not be read");
  if (t.mintAuthority === "unknown" && t.freezeAuthority === "unknown") issues.push("Token-2022 extensions could not be read");
  for (const e of exts) {
    if (e in CAUTION_EXTENSIONS) issues.push(CAUTION_EXTENSIONS[e]!);
    else if (!HARMLESS_EXTENSIONS.has(e)) issues.push(`unrecognised Token-2022 extension "${e}" is set`);
  }
  if (issues.length === 0) {
    return make("authorities", "pass", 0, threshold,
      "Mint and freeze authorities are revoked and no transfer fee or transfer hook extension is set.", "solana_rpc", ENDPOINTS.rpcAccount);
  }
  const text = issues.join("; ");
  return make("authorities", "caution", issues.length, threshold,
    `${issues.length} authority issue${issues.length === 1 ? "" : "s"}: ${text}.`, "solana_rpc", ENDPOINTS.rpcAccount);
}

function liquidityAge(s: MarketSnapshot, sizeUsd: number, p: Policy): Signal {
  const required = Math.max(p.minReserveUsd, p.minReserveSizeMultiple * sizeUsd);
  const failAt = p.failReserveSizeMultiple * sizeUsd;
  const threshold = `reserve >= ${usd(required)} and age >= ${p.minAgeHours}h; fail if reserve < ${usd(failAt)}`;
  if (s.pools.length === 0) {
    return make("liquidity_age", "insufficient", null, threshold,
      "No pools were found, so liquidity and age could not be measured.", "coingecko", ENDPOINTS.pools);
  }
  const reserve = s.pools.reduce((sum, pl) => sum + pl.reserveUsd, 0);
  if (reserve < failAt) {
    return make("liquidity_age", "fail", Math.round(reserve), threshold,
      `Pools hold ${usd(reserve)} in reserves, under ${p.failReserveSizeMultiple}x the ${usd(sizeUsd)} trade size (${usd(failAt)}).`,
      "coingecko", ENDPOINTS.pools);
  }
  const now = Date.parse(s.fetchedAt);
  const poolTimes = s.pools.map((pl) => (pl.createdAt ? Date.parse(pl.createdAt) : NaN)).filter((x) => !Number.isNaN(x));
  const births: number[] = [];
  if (poolTimes.length > 0) births.push(Math.min(...poolTimes));
  const tokenTime = s.token?.createdAt ? Date.parse(s.token.createdAt) : NaN;
  if (!Number.isNaN(tokenTime)) births.push(tokenTime);
  if (births.length === 0 || Number.isNaN(now)) {
    return make("liquidity_age", "insufficient", Math.round(reserve), threshold,
      `Pools hold ${usd(reserve)} in reserves, but no creation time was available to measure age.`, "coingecko", ENDPOINTS.pools);
  }
  const ageHours = Math.max(0, (now - Math.max(...births)) / 3_600_000);
  if (ageHours < p.minVerdictAgeHours) {
    return make("liquidity_age", "insufficient", Math.round(reserve), threshold,
      `Liquidity is only ${round1(ageHours * 60)} minutes old; market data needs at least ${p.minVerdictAgeHours}h before a verdict.`,
      "coingecko", ENDPOINTS.pools);
  }
  const status: Status = reserve < required || ageHours < p.minAgeHours ? "caution" : "pass";
  return make("liquidity_age", status, Math.round(reserve), threshold,
    `Pools hold ${usd(reserve)} in reserves against ${usd(required)} required for a ${usd(sizeUsd)} trade, and liquidity is ${formatAge(ageHours)} old (minimum ${p.minAgeHours}h).`,
    "coingecko", ENDPOINTS.pools);
}

function formatAge(hours: number): string {
  if (hours > 48) return `${Math.floor(hours / 24)} days`;
  return `${round1(hours)}h`;
}

function saturatedPools(s: MarketSnapshot): string[] {
  const counts = new Map<string, number>();
  for (const t of s.trades ?? []) counts.set(t.pool, (counts.get(t.pool) ?? 0) + 1);
  const full = new Set(s.saturatedTradePools ?? []);
  for (const [pool, n] of counts) if (n >= TRADE_PAGE_LIMIT) full.add(pool);
  return [...full].filter((pool) => counts.has(pool));
}

export function measureSample(s: MarketSnapshot): Sample {
  const trades = s.trades ?? [];
  const times = trades.map((t) => Date.parse(t.blockTime)).filter((x) => !Number.isNaN(x));
  const spanMinutes = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 60_000 : 0;
  return {
    trades: trades.length,
    spanMinutes,
    wallets: new Set(trades.map((t) => t.wallet)).size,
    saturated: saturatedPools(s).length > 0,
  };
}

const listText = (items: string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0] ?? "";

function sampleSufficiency(s: MarketSnapshot, sample: Sample, p: Policy): Signal {
  const threshold = `>= ${p.minTrades} trades, >= ${p.minSpanMinutes} min span (met when a pool hits the ${TRADE_PAGE_LIMIT}-trade API cap), >= ${p.minWallets} wallets`;
  if (!s.trades) {
    return make("sample_sufficiency", "insufficient", null, threshold,
      "No trade sample was available.", "coingecko", ENDPOINTS.trades);
  }
  const spanOk = sample.spanMinutes >= p.minSpanMinutes || sample.saturated === true;
  const missing = [
    ...(sample.trades < p.minTrades ? [`${p.minTrades} trades`] : []),
    ...(spanOk ? [] : [`a ${p.minSpanMinutes}-minute span`]),
    ...(sample.wallets < p.minWallets ? [`${p.minWallets} wallets`] : []),
  ];
  const measured = `Sample has ${sample.trades} trades over ${round1(sample.spanMinutes)} minutes from ${sample.wallets} wallets`;
  const capNote = sample.saturated && sample.spanMinutes < p.minSpanMinutes
    ? ` CoinGecko returns at most ${TRADE_PAGE_LIMIT} recent trades per pool and a sampled pool hit that cap, so the short window reflects heavy trading and the ${p.minSpanMinutes}-minute span counts as met.`
    : "";
  const reason = missing.length
    ? `${measured}; it needs at least ${listText(missing)}.${capNote}`
    : `${measured} (minimum ${p.minTrades} trades, ${p.minSpanMinutes} minutes, ${p.minWallets} wallets).${capNote}`;
  return make("sample_sufficiency", missing.length ? "insufficient" : "pass", sample.trades, threshold, reason,
    "coingecko", ENDPOINTS.trades);
}

export const HONEYPOT_REASON = "CoinGecko flags this token as a honeypot, meaning holders may not be able to sell it, so the exit test fails";

function exitTest(s: MarketSnapshot, p: Policy): Signal {
  const b = p.exitLossPct1x;
  const threshold = `loss <= ${b.pass}% at 1x and <= ${p.exitLossPct3x}% at 3x; fail > ${b.fail}% at 1x or if CoinGecko flags a honeypot`;
  const one = s.roundTrips?.find((r) => r.multiplier === 1);
  if (s.token?.isHoneypot === true) {
    const quote = one
      ? one.sellLimit === "exceeds_depth"
        ? " Jupiter could not route the full sell back into the current pool in one swap at 1x, though smaller sells route."
        : one.lossPct !== null
          ? ` Jupiter quoted a round trip losing ${pct(one.lossPct)} at 1x, but a quote does not prove a sell will go through.`
          : " Jupiter returned no round-trip quote at 1x either."
      : " Jupiter returned no round-trip quote at 1x either.";
    return make("exit_test", "fail", one?.lossPct != null ? round1(one.lossPct) : null, threshold,
      `${HONEYPOT_REASON}.${quote}`, "coingecko", ENDPOINTS.tokenInfo);
  }
  if (!one) {
    return make("exit_test", "insufficient", null, threshold,
      "No round-trip quote at 1x trade size was available.", "jupiter", ENDPOINTS.jupiterQuote);
  }
  if (one.sellLimit === "exceeds_depth" || one.lossPct === null) {
    return make("exit_test", "fail", null, threshold,
      "Jupiter cannot sell this size back into the current pool in one swap; smaller sells route.",
      "jupiter", ENDPOINTS.jupiterQuote);
  }
  const three = s.roundTrips?.find((r) => r.multiplier === 3);
  const threeLoss = three?.lossPct ?? null;
  let status: Status;
  if (one.lossPct > b.fail) status = "fail";
  else if (one.lossPct <= b.pass && threeLoss !== null && threeLoss <= p.exitLossPct3x) status = "pass";
  else status = "caution";
  const threeText = !three
    ? "no quote at 3x"
    : three.sellLimit === "exceeds_depth" || threeLoss === null
      ? "exceeds pool depth at 3x"
      : `${pct(threeLoss)} at 3x`;
  return make("exit_test", status, round1(one.lossPct), threshold,
    `Buying then selling ${usd(one.inUsd)} loses ${pct(one.lossPct)} at 1x and ${threeText} (limits ${b.pass}% and ${p.exitLossPct3x}%).`,
    "jupiter", ENDPOINTS.jupiterQuote);
}

function launchBundle(s: MarketSnapshot, p: Policy): Signal {
  const b = p.launchBundleBuyPct;
  const maxAge = p.launchBundleMaxPoolAgeHours;
  const threshold = `${bandText(b, "% of early buy volume in same-second, similar-size clusters")}; pools under ${maxAge}h only`;
  const none = (reason: string) => make("launch_bundle", "insufficient", null, threshold, reason, "coingecko", ENDPOINTS.trades);
  const now = Date.parse(s.fetchedAt);
  const births = s.pools.map((pl) => (pl.createdAt ? Date.parse(pl.createdAt) : NaN)).filter((x) => !Number.isNaN(x));
  if (births.length === 0 || Number.isNaN(now)) {
    return none("No pool creation time was available, so launch-time buys could not be located.");
  }
  const launch = Math.min(...births);
  const ageHours = (now - launch) / 3_600_000;
  if (ageHours > maxAge) {
    return none(`The first pool is ${formatAge(ageHours)} old (limit ${maxAge}h). CoinGecko returns only recent pool trades, so launch-time buys are not in the sample.`);
  }
  const timed = (s.trades ?? [])
    .map((t) => ({ t, ms: Date.parse(t.blockTime) }))
    .filter((x) => !Number.isNaN(x.ms));
  if (timed.length === 0) return none("No sampled trades were available to look for launch bundles.");
  const gapMinutes = (Math.min(...timed.map((x) => x.ms)) - launch) / 60_000;
  if (gapMinutes > BUNDLE_LAUNCH_GAP_MINUTES) {
    return none(`The earliest sampled trade is ${round1(gapMinutes)} minutes after the first pool was created (limit ${BUNDLE_LAUNCH_GAP_MINUTES} minutes). CoinGecko returns only the most recent trades, so launch-time buys are not in the sample.`);
  }
  const end = launch + BUNDLE_WINDOW_MINUTES * 60_000;
  const buys = timed.filter((x) => x.t.kind === "buy" && x.ms <= end && x.t.volumeUsd >= MIN_SIZE_USD);
  const total = buys.reduce((sum, x) => sum + x.t.volumeUsd, 0);
  if (buys.length < MIN_BUNDLE_BUYS || total <= 0) {
    return none(`Only ${buys.length} buys of at least ${usd(MIN_SIZE_USD)} were sampled in the first ${BUNDLE_WINDOW_MINUTES} minutes after pool creation; ${MIN_BUNDLE_BUYS} are needed.`);
  }
  const bySecond = new Map<number, Trade[]>();
  for (const x of buys) {
    const sec = Math.floor(x.ms / 1000);
    const list = bySecond.get(sec);
    if (list) list.push(x.t);
    else bySecond.set(sec, [x.t]);
  }
  let clustered = 0;
  let clusters = 0;
  for (const group of bySecond.values()) {
    const sorted = [...group].sort((x, y) => x.volumeUsd - y.volumeUsd || (x.wallet < y.wallet ? -1 : x.wallet > y.wallet ? 1 : 0));
    let i = 0;
    while (i < sorted.length) {
      const anchor = sorted[i]!.volumeUsd;
      let j = i;
      while (j < sorted.length && sorted[j]!.volumeUsd <= anchor * (1 + BUNDLE_SIZE_TOLERANCE)) j++;
      const members = sorted.slice(i, j);
      if (new Set(members.map((t) => t.wallet)).size >= BUNDLE_MIN_WALLETS) {
        clusters++;
        clustered += members.reduce((sum, t) => sum + t.volumeUsd, 0);
        i = j;
      } else {
        i++;
      }
    }
  }
  const v = (clustered * 100) / total;
  return make("launch_bundle", band(v, b), round1(v), threshold,
    `${clusters} cluster${clusters === 1 ? "" : "s"} of ${BUNDLE_MIN_WALLETS} or more wallets buying in the same second at sizes within ${BUNDLE_SIZE_TOLERANCE * 100}% of each other made up ${pct(v)} of ${usd(total)} sampled buy volume in the first ${BUNDLE_WINDOW_MINUTES} minutes after pool creation (limit ${b.pass}%). CoinGecko returns only recent trades, so launch buys outside the sample are not counted.`,
    "coingecko", ENDPOINTS.trades);
}

const CONTEXT_NOTES: Partial<Record<SignalId, string>> = {
  volume_concentration: " Arbitrage and market-making bots also produce this pattern, so it is shown as context and does not change the verdict.",
  launch_bundle: " Launch bundle detection is not yet validated by the benchmark, so it is shown as context and does not change the verdict.",
};
const CONTEXT_NOTE = " It is shown as context and does not change the verdict.";

export function capContextOnly(signals: Signal[], p: Policy): Signal[] {
  return signals.map((sg) =>
    p.contextOnlySignals.includes(sg.id) && sg.status === "fail"
      ? { ...sg, status: "caution", reason: sg.reason + (CONTEXT_NOTES[sg.id] ?? CONTEXT_NOTE) }
      : sg,
  );
}

export function insiderInfo(s: MarketSnapshot): InsiderInfo | null {
  const t = s.token;
  if (!t) return null;
  const info: InsiderInfo = {
    developerAddress: t.developerAddress ?? null,
    developerHoldingPct: t.developerHoldingPct ?? null,
    holderCount: t.holderCount,
    holderDistribution: t.holderDistribution ?? null,
    launchpad: t.launchpad ?? null,
    isHoneypot: t.isHoneypot ?? null,
    gtScore: t.gtScore,
    gtScoreDetails: t.gtScoreDetails ?? null,
    endpoint: ENDPOINTS.tokenInfo,
  };
  return Object.entries(info).some(([k, x]) => k !== "endpoint" && x !== null) ? info : null;
}

export function computeSignals(s: MarketSnapshot, sizeUsd: number, p: Policy, sample: Sample): Signal[] {
  return capContextOnly([
    volumeConcentration(s, p),
    roundTripWallets(s, p),
    sizeUniformity(s, p),
    turnover(s, p),
    poolDivergence(s, p),
    holderConcentration(s, p),
    authorities(s),
    liquidityAge(s, sizeUsd, p),
    sampleSufficiency(s, sample, p),
    exitTest(s, p),
    launchBundle(s, p),
  ], p);
}
