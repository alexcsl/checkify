import { defaultPolicy, type RoundTrip, type Signal, type SignalId, type Source, type Status, type Verdict } from "@checkify/core";

export type QuotedTrip = RoundTrip & { outUsd: number; lossPct: number };

/** A round trip with a full sell quote. False when the sell could not route at this size. */
export function isQuoted(r: RoundTrip): r is QuotedTrip {
  return r.outUsd !== null && r.lossPct !== null && Number.isFinite(r.outUsd) && Number.isFinite(r.lossPct);
}

export const noSellRoute = "No single sell route at this size";
export const noSellRouteDetail = "Jupiter can't sell it all back in one swap. Smaller sizes still route.";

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

export interface ExitFigures {
  inText: string;
  backText: string;
  lostText: string;
  lostCents: number;
  lossPct: number;
  pctText: string;
  tone: "pass" | "caution" | "fail";
}

/** Every dollar figure for one quote, from one place, so the receipt, curve, sticky bar and share card can never disagree by a cent. */
export function exitFigures(inUsd: number, outUsd: number): ExitFigures {
  const inCents = Math.round(inUsd * 100);
  const backCents = outUsd >= inUsd ? Math.round(outUsd * 100) : Math.floor(outUsd * 100 + 1e-6);
  const lostCents = Math.max(inCents - backCents, 0);
  const lossPct = inUsd > 0 ? ((inUsd - outUsd) / inUsd) * 100 : 0;
  return {
    inText: usd(inUsd),
    backText: backUsd(outUsd, inUsd),
    lostText: lostCents === 0 ? usd(0) : usdCents(lostCents / 100),
    lostCents,
    lossPct,
    pctText: signedPct(-lossPct),
    tone: lossTone(lossPct),
  };
}

/** "-30.5%, you lose $152.60" */
export function lossSentence(f: ExitFigures): string {
  return f.lostCents > 0 ? `${f.pctText}, you lose ${f.lostText}` : `${f.pctText}, nothing lost`;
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

/** The typed trade size as a number, or NaN when it is not a plain positive amount ("1e9", "-50", "1.2.3"). Commas may group thousands. */
export function parseSize(text: string): number {
  const t = text.trim().replace(/^\$/, "");
  return /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t) ? Number(t.replace(/,/g, "")) : NaN;
}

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
export const thresholdSentence = "Pass: 5% or less. Fail: over 15%.";

/** Rounds down to two significant figures, so a safe size is never overstated: 1,074 becomes 1,000. */
export function roundDownSig(n: number, digits = 2): number {
  if (!(n > 0)) return 0;
  const step = 10 ** Math.max(Math.floor(Math.log10(n)) - digits + 1, 0);
  return Math.floor(n / step) * step;
}

export const terms = {
  priceImpact: "How much your own order moves the price against you.",
  roundTrip: "What you lose if you buy and sell straight back.",
  safeExit: "Largest trade that loses 5% or less when sold straight back.",
  depth: "Money in the pool to buy your tokens when you sell.",
  insiders: "Share held by top wallets. If they sell, price can drop.",
} as const;

export function usdCompact(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: n < 1000 ? 0 : 1 });
}

export function signedPct(change: number): string {
  const sign = Math.abs(change) > 0 && pctText(change) !== "0.0%" ? (change > 0 ? "+" : "-") : "";
  return `${sign}${pctText(change)}`;
}

/** A percent without its sign, at the receipt's precision: two decimals under 1%, one above. */
export function pctText(n: number): string {
  const abs = Math.abs(n);
  const digits = abs > 0 && abs < 1 ? 2 : 1;
  const shown = abs > 0 && abs < 0.01 ? 0.01 : Number(abs.toFixed(digits));
  return `${shown.toFixed(digits)}%`;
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

/** The engine reason for a check, in plain words. The sample check drops API detail and says what is missing. */
export function checkReason(s: Pick<Signal, "id" | "status" | "reason">): string {
  if (s.id === "sample_sufficiency") {
    const m = /Sample has (\d+) trades over ([\d.]+) minutes from (\d+) wallets(?:; it needs at least ([^.]+)\.)?/.exec(s.reason);
    if (m) {
      const [, trades, minutes, wallets, needs] = m;
      if (!needs) return `${Number(trades).toLocaleString("en-US")} trades from ${Number(wallets).toLocaleString("en-US")} wallets over ${duration(Number(minutes))}. Enough to judge.`;
      const have: string[] = [];
      if (/wallets/.test(needs)) have.push(`${wallets} wallets`);
      if (/trades/.test(needs)) have.push(`${trades} trades`);
      if (/span/.test(needs)) have.push(`${duration(Number(minutes))} of trading`);
      return `Only ${have.join(", ") || `${trades} trades`} in the sample; we need ${needs.replace(/a (\d+)-minute span/, "$1 minutes")}.`;
    }
  }
  return humanizeReason(s.reason);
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
  if (verdict === "holds") return "all checks passed";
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

/** The line under a verdict when no failing check names the reason itself. */
export function verdictNote(verdict: Verdict, sizeUsd: number): string | null {
  if (verdict === "holds") return `All checks passed at ${usd(sizeUsd)}.`;
  if (verdict === "insufficient") return "Too little data to judge. Treat it as unproven.";
  return null;
}

const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const onePct = (n: number) => `${Number(n.toFixed(1))}%`;

/** One short line naming what a failing or caution check found, with its number where the engine gives one. */
export function reasonLine(s: Pick<Signal, "id" | "status" | "value" | "reason">, roundTrips: RoundTrip[] | null = null): string {
  const limit = /\(limit ([^)]+)\)/.exec(s.reason)?.[1];
  const withLimit = (text: string) => (limit ? `${text} (limit ${limit})` : text);
  const plain = capitalize(plainReason(s.status === "fail" ? "fails" : s.status === "caution" ? "caution" : "insufficient", s.id, s.reason));
  if (s.status === "insufficient" && s.id !== "sample_sufficiency") return `${signalLabel[s.id]}: not enough data`;
  switch (s.id) {
    case "exit_test": {
      if (/honeypot/i.test(s.reason)) return "CoinGecko flags it as a honeypot";
      const trips = [...(roundTrips ?? [])].sort((a, b) => a.multiplier - b.multiplier);
      const main = trips.find((r) => r.multiplier === 1);
      if (!main) return plain;
      if (!isQuoted(main)) return `No single sell route for ${usd(main.inUsd)}`;
      if (main.lossPct > defaultPolicy.exitLossPct1x.pass) return `Selling ${usd(main.inUsd)} straight back loses ${pctText(main.lossPct)}`;
      const big = trips.find((r) => r.multiplier === 3);
      if (big && !isQuoted(big)) return `No single sell route for ${usd(big.inUsd)}`;
      if (big && big.lossPct > defaultPolicy.exitLossPct3x) return `At ${usd(big.inUsd)}, selling back loses ${pctText(big.lossPct)}`;
      return plain;
    }
    case "turnover":
      return s.value === null ? plain : withLimit(`24h volume is ${s.value}x the pool`);
    case "holder_concentration":
      return s.value === null ? plain : withLimit(`Top 10 wallets hold ${onePct(s.value)} of supply`);
    case "size_uniformity":
      return s.value === null ? plain : withLimit(`${onePct(s.value)} of trades are the same size`);
    case "round_trip_wallets":
      if (s.value === null) return plain;
      return /may be market making/i.test(s.reason)
        ? withLimit(`One-pool trading, possibly market making, made ${onePct(s.value)} of volume`)
        : withLimit(`Wallets trading in circles made ${onePct(s.value)} of volume`);
    case "pool_divergence":
      return s.value === null ? plain : withLimit(`One pool is priced ${onePct(s.value)} away from the rest`);
    case "liquidity_age": {
      const depth = /hold (\$[\d,]+) in reserves against (\$[\d,]+) required/.exec(s.reason);
      const age = /liquidity is (.+?) old \(minimum (.+?)\)/.exec(s.reason);
      const parts: string[] = [];
      if (depth && Number(depth[1]!.replace(/\D/g, "")) < Number(depth[2]!.replace(/\D/g, ""))) parts.push(`Pool holds ${depth[1]}, needs ${depth[2]}`);
      if (age && s.status !== "pass" && parts.length === 0) parts.push(`Pool is ${age[1]} old, needs ${age[2]}`);
      if (s.status === "fail" && s.value !== null && !depth) parts.push(s.value < 1 ? "The pool holds no money" : `Pool holds only ${usd(s.value)}`);
      return parts.join("; ") || plain;
    }
    case "authorities": {
      const rwa = /tokenized (\w+)/.exec(s.reason)?.[1];
      return rwa ? `${plain}, as with most tokenized ${rwa}s` : plain;
    }
    default:
      return plain;
  }
}

/** A compact value for a check row: "0.2x pool", "40.4% top 10". Null when the engine gave no number. The exit loss comes from the quote itself, so it matches the receipt. */
export function checkValue(s: Pick<Signal, "id" | "status" | "value"> & { reason?: string }, roundTrips: RoundTrip[] | null = null): string | null {
  if (s.status === "insufficient") return null;
  if (s.id === "pool_divergence" && (s.value === null || /nothing to compare|enough to compare/i.test(s.reason ?? ""))) {
    return !s.reason || /single pool|only one|one pool/i.test(s.reason) ? "Single pool" : "No pair to compare";
  }
  if (s.value === null) {
    if (s.id === "authorities" && s.status === "pass") return "revoked";
    return s.status === "pass" ? "Passed" : null;
  }
  switch (s.id) {
    case "exit_test": {
      const main = roundTrips?.find((r) => r.multiplier === 1);
      return `${signedPct(-(main && isQuoted(main) ? main.lossPct : s.value))} at your size`;
    }
    case "liquidity_age":
      return `${usdCompact(s.value)} in pools`;
    case "pool_divergence":
      return `${onePct(s.value)} gap`;
    case "turnover":
      return `${s.value}x the pool`;
    case "size_uniformity":
      return `${onePct(s.value)} same size`;
    case "holder_concentration":
      return `top 10 hold ${onePct(s.value)}`;
    case "authorities":
      return s.status === "pass" ? "revoked" : null;
    case "sample_sufficiency":
      return `${s.value.toLocaleString("en-US")} trades`;
    case "volume_concentration":
      return `top 5 made ${onePct(s.value)}`;
    case "round_trip_wallets":
    case "launch_bundle":
      return `${onePct(s.value)} of volume`;
    default:
      return null;
  }
}

/** "Low confidence, few trades." Null when confidence is high. The reason mirrors how the engine lowers confidence. */
export function confidenceNote(
  confidence: string,
  signals: Pick<Signal, "id" | "status">[],
  sample: { trades: number; wallets: number; spanMinutes: number; saturated?: boolean },
): string | null {
  if (confidence === "high") return null;
  const level = `${capitalize(confidence)} confidence`;
  const p = defaultPolicy;
  const missing = signals.filter((s) => s.status === "insufficient" && !p.contextOnlySignals.includes(s.id));
  const busy = sample.saturated === true;
  const why =
    missing.length === 1
      ? `no data for ${signalLabel[missing[0]!.id].toLowerCase()}`
      : missing.length > 1
        ? `${missing.length} checks had no data`
        : !busy && sample.trades < 2 * p.minTrades
          ? "few trades"
          : !busy && sample.spanMinutes < 2 * p.minSpanMinutes
            ? "a short trading window"
            : sample.wallets < 2 * p.minWallets
              ? "few wallets"
              : null;
  return why ? `${level}, ${why}.` : `${level}.`;
}

/** The clause after a compare headline when the two verdicts differ: ", and DTC fails the market checks". */
export function compareCaveat(win: { name: string; verdict: Verdict }, lose: { name: string; verdict: Verdict }): string {
  if (win.verdict === lose.verdict) return "";
  const side = lose.verdict !== "holds" ? lose : win;
  switch (side.verdict) {
    case "fails":
      return side === lose ? `, and ${side.name} fails the market checks` : `, but ${side.name} fails the market checks`;
    case "caution":
      return `, but ${side.name} is a caution`;
    case "insufficient":
      return `, but ${side.name} is not verified`;
    default:
      return "";
  }
}

const CRUDE_PART = /porn|nsfw|hentai|onlyfans|nazi|hitler|fuck|shit|chinga|nigg|fag{1,2}ot|cunt|whore|trump|biden|kamala|obama|putin|melania/;
const CRUDE_START = /(?:^|[^a-z])(?:sex|rape|slut|pussy|tits)/;
const CRUDE_WORD = /(?:^|[^a-z])(?:maga|cum|dick|cock|anal|ass)(?:$|[^a-z])/;

/** True when a token's symbol or name is crude, sexual, a slur or political, so it stays out of showcases. */
export function unshowable(token: { symbol?: string | null; name?: string | null }): boolean {
  return [token.symbol, token.name].some((raw) => {
    if (!raw) return false;
    const t = raw.normalize("NFKC").toLowerCase();
    return CRUDE_PART.test(t) || CRUDE_START.test(t) || CRUDE_WORD.test(t);
  });
}

export interface MarketFacts {
  reserveUsd: number | null;
  volume24hUsd: number | null;
  top10Pct: number | null;
  holders: number | null;
  poolAge: string | null;
  gtScore: number | null;
  rwa: string | null;
}

/** The CoinGecko market numbers a check already carries, read from its signals and token info. */
export function marketFacts(signals: Pick<Signal, "id" | "value" | "reason">[], insider: { holderCount: number | null; gtScore: number | null } | null | undefined): MarketFacts {
  const find = (id: SignalId) => signals.find((s) => s.id === id);
  const liquidity = find("liquidity_age");
  const turnover = find("turnover");
  const holders = find("holder_concentration");
  const reserveFromTurnover = /pool reserves of \$([\d,]+)/.exec(turnover?.reason ?? "")?.[1];
  const volume = /24h volume of \$([\d,]+)/.exec(turnover?.reason ?? "")?.[1];
  const age = /liquidity is (\d+(?:\.\d+)?)(h| days) old/.exec(liquidity?.reason ?? "");
  const rwa = /tokenized (\w+)/.exec(find("authorities")?.reason ?? "")?.[1] ?? /tokenized (\w+)/.exec(holders?.reason ?? "")?.[1] ?? null;
  const reserve = liquidity?.value ?? (reserveFromTurnover ? Number(reserveFromTurnover.replace(/,/g, "")) : null);
  return {
    reserveUsd: reserve !== null && reserve >= 0 ? reserve : null,
    volume24hUsd: volume ? Number(volume.replace(/,/g, "")) : null,
    top10Pct: holders?.value ?? null,
    holders: insider?.holderCount ?? null,
    poolAge: age ? ageText(Number(age[1]), age[2] === "h" ? "hours" : "days") : null,
    gtScore: insider?.gtScore ?? null,
    rwa,
  };
}

function ageText(n: number, unit: "hours" | "days"): string {
  const days = unit === "days" ? n : n / 24;
  if (days >= 730) return `${(days / 365).toFixed(1)} years`;
  if (days >= 60) return `${Math.floor(days / 30)} months`;
  if (days >= 2) return `${Math.floor(days)} days`;
  return `${Math.round(days * 24)} hours`;
}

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
