import { defaultPolicy, type RoundTrip, type SignalId, type Source, type Status, type Verdict } from "@checkify/core";

export type QuotedTrip = RoundTrip & { outUsd: number; lossPct: number };

/** A round trip with a full sell quote. False when the sell could not route at this size. */
export function isQuoted(r: RoundTrip): r is QuotedTrip {
  return r.outUsd !== null && r.lossPct !== null && Number.isFinite(r.outUsd) && Number.isFinite(r.lossPct);
}

export const noSellRoute = "No single sell route at this size";
export const noSellRouteDetail = "Jupiter could not sell the full amount back into the current pool in one swap. Smaller sells still route.";

export function usd(n: number): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  const digits = Math.abs(n) >= 100 && whole ? 0 : 2;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function usdCents(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** What comes back, rounded down to the cent so it never reads as equal to what went in when something was lost. */
export function backUsd(outUsd: number, inUsd: number): string {
  if (outUsd >= inUsd) return usd(outUsd);
  return usdCents(Math.floor(outUsd * 100 + 1e-6) / 100);
}

/** The dollar loss on a round trip, rounded up to the cent so a real loss never shows as $0. */
export function lossUsd(inUsd: number, outUsd: number): string {
  const lost = Math.max(inUsd - outUsd, 0);
  return lost === 0 ? usd(0) : usdCents(Math.ceil(lost * 100 - 1e-6) / 100);
}

/** "$500 → $499.61, -0.08%" */
export function exitLine(inUsd: number, outUsd: number, lossPct: number): string {
  return `${usd(inUsd)} → ${backUsd(outUsd, inUsd)}, ${signedPct(-lossPct)}`;
}

export function feeUsd(sizeUsd: number): string {
  return usd(Math.round(sizeUsd * FEE_BPS) / 10_000);
}

export const FEE_BPS = 30;

export const MIN_SIZE_USD = 10;
export const MAX_SIZE_USD = 100_000;

/** Null when the trade size is one the API accepts. */
export function sizeError(sizeUsd: number): string | null {
  return Number.isFinite(sizeUsd) && sizeUsd >= MIN_SIZE_USD && sizeUsd <= MAX_SIZE_USD
    ? null
    : "Enter a trade size between $10 and $100,000.";
}

/** The exit test's own bands applied to one round-trip loss: pass at 5% or less, fail above 15%. */
export function lossTone(lossPct: number): "pass" | "caution" | "fail" {
  const band = defaultPolicy.exitLossPct1x;
  return lossPct > band.fail ? "fail" : lossPct <= band.pass ? "pass" : "caution";
}
export const thresholdSentence = "Pass: lose 5% or less at your size. Fail: lose more than 15%.";

export function usdCompact(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: n < 1000 ? 0 : 1 });
}

export function signedPct(change: number): string {
  const abs = Math.abs(change);
  const digits = abs > 0 && abs < 1 ? 2 : 1;
  const shown = abs > 0 && abs < 0.01 ? 0.01 : Number(abs.toFixed(digits));
  const sign = shown === 0 ? "" : change > 0 ? "+" : "-";
  return `${sign}${shown.toFixed(digits)}%`;
}

export function shortAddress(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}...${a.slice(-4)}` : a;
}

export function utcStamp(iso: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${date}, ${time} UTC`;
}

export function timeAgo(iso: string, nowMs = Date.now()): string {
  const minutes = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export function tokenSymbol(symbol: string | null | undefined, mint: string): string {
  return symbol ? symbol.replace(/^\$/, "") : shortAddress(mint);
}

export function tokenTitle(token: { symbol: string; name: string } | null | undefined, mint: string): string {
  if (!token) return shortAddress(mint);
  const symbol = token.symbol.replace(/^\$/, "");
  return !token.name || token.name.toLowerCase() === symbol.toLowerCase() ? symbol : `${token.name} (${symbol})`;
}

export function duration(minutes: number): string {
  if (minutes < 60) {
    const m = Math.round(minutes);
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  if (minutes < 120) return `${Math.round(minutes)} minutes`;
  if (minutes < 2880) return `${(minutes / 60).toFixed(1)} hours`;
  return `${(minutes / 1440).toFixed(1)} days`;
}

/** Rewrites long minute counts in engine reasons ("1111.7 minutes") as hours or days. */
export function humanizeReason(text: string): string {
  return text.replace(/\b(\d+(?:\.\d+)?) minutes\b/g, (match, n: string) => {
    const minutes = Number(n);
    return Number.isFinite(minutes) && minutes >= 120 ? duration(minutes) : match;
  });
}

export const verdictShort: Record<Verdict, string> = {
  holds: "Holds",
  caution: "Caution",
  fails: "Fails",
  insufficient: "Not verified",
};

export function noSafeSize(safe: { usd: number; maxLossPct: number }, trips: RoundTrip[] | null | undefined): string {
  const limited = trips?.some((r) => r.inUsd === safe.usd && r.sellLimit === "exceeds_depth");
  return limited ? `None. Even ${usd(safe.usd)} has no single sell route.` : `None. Even ${usd(safe.usd)} loses more than ${safe.maxLossPct}%.`;
}

/** One plain-words reason for a verdict, from the deciding signal and its engine reason. */
export function plainReason(verdict: Verdict, signal: string | null, reason: string | null): string {
  if (verdict === "holds") return "every deciding signal passed";
  const text = reason ?? "";
  switch (signal) {
    case "exit_test":
      if (/honeypot/i.test(text)) return "flagged as a honeypot";
      if (/No round-trip quote/i.test(text)) return "no exit quote at this size";
      if (/cannot sell this size back/i.test(text)) return "this size cannot be sold back in one swap";
      return verdict === "fails" ? "selling back loses more than 15%" : "selling back costs more than 5% at some size";
    case "authorities":
      if (/could not be (read|checked|verified)|unavailable/i.test(text)) return "mint settings could not be read";
      if (/issuer can/i.test(text)) return "issuer controls transfers";
      if (/freeze/i.test(text)) return "issuer can freeze accounts";
      if (/mint authority .* active/i.test(text)) return "issuer can mint more tokens";
      return "risky token settings";
    case "liquidity_age":
      if (/No pools/i.test(text)) return "no pools found";
      if (/only .* old|no creation time/i.test(text)) return "pool is too new to judge";
      if (/under \d+x the/i.test(text)) return "pool is too thin for this size";
      return "pool is thin or new for this size";
    case "pool_divergence":
      return "pools disagree on price";
    case "turnover":
      return "volume is out of line with liquidity";
    case "size_uniformity":
      return "trade sizes look scripted";
    case "holder_concentration":
      return "a few wallets hold most of the supply";
    case "sample_sufficiency":
      return "too few trades to judge";
    case "round_trip_wallets":
      return "wallets trading in circles";
    default:
      return verdict === "insufficient" ? "not enough data to judge" : "one check is outside its range";
  }
}

export const verdictLabel: Record<Verdict, string> = {
  holds: "Market holds",
  caution: "Caution",
  fails: "Market fails",
  insufficient: "Not verified",
};

export const verdictSummary: Record<Verdict, string> = {
  holds: "Every deciding signal passed at this trade size.",
  caution: "At least one signal is outside its pass range. The reasons are below.",
  fails: "At least one signal crossed its fail threshold. Getting out may cost more than the chart suggests.",
  insufficient: "Checkify could not verify this market: there is not enough trade or pool data yet. Unverified long-tail tokens often go bad, so treat it as unproven.",
};

export const statusLabel: Record<Status, string> = {
  pass: "Pass",
  caution: "Caution",
  fail: "Fail",
  insufficient: "Too little data",
};

export const signalLabel: Record<SignalId, string> = {
  exit_test: "Exit test",
  liquidity_age: "Liquidity and age",
  pool_divergence: "Price gap between pools",
  turnover: "Volume against liquidity",
  size_uniformity: "Trade-size uniformity",
  holder_concentration: "Holder concentration",
  authorities: "Mint and freeze authorities",
  sample_sufficiency: "Sample size",
  volume_concentration: "Volume concentration",
  round_trip_wallets: "Round-trip wallets",
  launch_bundle: "Launch bundle",
};

export const signalOrder: SignalId[] = Object.keys(signalLabel) as SignalId[];

const sourceName: Record<Source, string> = {
  coingecko: "CoinGecko",
  jupiter: "Jupiter",
  solana_rpc: "Solana RPC",
};

export function sourceText(source: Source, endpoint: string): { name: string; detail: string } {
  if (source === "coingecko") return { name: sourceName.coingecko, detail: endpoint };
  if (source === "jupiter") return { name: sourceName.jupiter, detail: "Quote API, buy and sell legs" };
  return { name: sourceName.solana_rpc, detail: "getAccountInfo on the mint" };
}
