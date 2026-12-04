import type { SignalId, Source, Status, Verdict } from "@checkify/core";

export function usd(n: number): string {
  const digits = Math.abs(n) >= 100 ? 0 : 2;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function usdCompact(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: n < 1000 ? 0 : 1 });
}

export function signedPct(change: number): string {
  const rounded = Math.round(change * 10) / 10;
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  return `${sign}${Math.abs(rounded).toFixed(1)}%`;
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

export function duration(minutes: number): string {
  if (minutes < 120) return `${Math.round(minutes)} minutes`;
  return `${(minutes / 60).toFixed(1)} hours`;
}

export const verdictLabel: Record<Verdict, string> = {
  holds: "Market holds",
  caution: "Caution",
  fails: "Market fails",
  insufficient: "Insufficient data",
};

export const verdictSummary: Record<Verdict, string> = {
  holds: "Every deciding signal passed at this trade size.",
  caution: "At least one signal is outside its pass range. The reasons are below.",
  fails: "At least one signal crossed its fail threshold. Getting out may cost more than the chart suggests.",
  insufficient: "There is not enough data to judge this market yet.",
};

export const statusLabel: Record<Status, string> = {
  pass: "Pass",
  caution: "Caution",
  fail: "Fail",
  insufficient: "No data",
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
