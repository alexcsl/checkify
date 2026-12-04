import { defaultPolicy, type CheckResult, type RoundTrip, type Verdict } from "@checkify/core";
import mockIndex from "./mocks/index.json";

export interface SampleTrade {
  wallet: string;
  kind: "buy" | "sell";
  volumeUsd: number;
}

export interface CheckResponse extends CheckResult {
  token?: { symbol: string; name: string } | null;
  trades?: SampleTrade[];
}

export interface ExampleToken {
  mint: string;
  symbol: string;
  name: string;
  verdict: Verdict;
}

export interface ConfusionMatrix {
  holds: { good: number; bad: number };
  caution: { good: number; bad: number };
  fails: { good: number; bad: number };
  insufficient: { good: number; bad: number };
}

export interface BenchmarkReport {
  cohorts: number;
  labelled: number;
  firstLabelsOn: string;
  heldOut: {
    confusion: ConfusionMatrix | null;
    falseHolds: number | null;
    upperBound95: number | null;
  };
}

export class CheckError extends Error {
  readonly kind: "invalid" | "not_found" | "network" | "server";
  constructor(kind: CheckError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "");

export const usingMocks = !API_URL;

export function blinkUrl(mint: string, sizeUsd: number): string | null {
  if (!API_URL) return null;
  const action = `${API_URL}/actions/check?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
  return `https://dial.to/?action=${encodeURIComponent(`solana-action:${action}`)}`;
}
export const examples = mockIndex as ExampleToken[];

const mocks = import.meta.glob<CheckResponse>(["./mocks/*.json", "!./mocks/index.json"], { import: "default" });

export interface SwapQuote {
  side: "buy" | "sell";
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  minOutAmount: string;
  inDecimals: number;
  outDecimals: number;
  sizeUsd: number;
  priceImpactPct: number;
  routeLabels: string[];
  slippageBps: number;
  feeBps: number;
  feeReason: string | null;
}

export interface SwapBuild {
  transaction: string;
  expiresAt: string;
  lastValidBlockHeight: number;
  quote: SwapQuote;
}

export const swapAvailable = !!API_URL;

export type SwapRequest =
  | { side: "buy"; mint: string; sizeUsd: number }
  | { side: "sell"; mint: string; amount: string };

export async function buildSwap(req: SwapRequest, userPublicKey: string): Promise<SwapBuild> {
  if (!API_URL) throw new CheckError("server", "Swaps need the live API.");
  let res: Response;
  try {
    res = await fetch(`${API_URL}/swap/build`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ ...req, userPublicKey }),
    });
  } catch {
    throw new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
  }
  if (res.status === 422) throw new CheckError("not_found", "Jupiter found no route for this token at this size.");
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    const when = Number.isFinite(wait) && wait > 0 && wait < 120 ? `in ${wait} seconds` : "later";
    throw new CheckError("server", `Too many quotes right now. Try again ${when}.`);
  }
  if (res.status === 400) {
    throw new CheckError("invalid", req.side === "sell" ? "This token or amount cannot be sold through Checkify." : "This token or size cannot be bought through Checkify.");
  }
  if (!res.ok) throw new CheckError("server", "Could not build the swap right now. Try again in a minute.");
  return (await res.json()) as SwapBuild;
}

const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isMint(value: string): boolean {
  return MINT_PATTERN.test(value);
}

export async function checkToken(mint: string, sizeUsd: number): Promise<CheckResponse> {
  if (!isMint(mint)) {
    throw new CheckError("invalid", "That is not a Solana mint address. Paste the 32 to 44 character address of the token.");
  }
  if (!Number.isFinite(sizeUsd) || sizeUsd < 10 || sizeUsd > 100_000) {
    throw new CheckError("invalid", "Enter a trade size between $10 and $100,000.");
  }

  if (!API_URL) {
    const load = mocks[`./mocks/${mint}.json`];
    if (!load) {
      throw new CheckError(
        "not_found",
        "Demo mode only has recorded data for the example tokens below. Pick one of them, or run with VITE_API_URL set for live checks.",
      );
    }
    return load();
  }

  const url = `${API_URL}/check?mint=${encodeURIComponent(mint)}&size=${encodeURIComponent(String(sizeUsd))}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json" } });
  } catch {
    throw new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
  }
  if (res.status === 404) {
    throw new CheckError("not_found", "No pools were found for this mint on Solana.");
  }
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    const when = Number.isFinite(wait) && wait > 0 && wait < 120 ? `in ${wait} seconds` : "later";
    throw new CheckError("server", `Too many checks right now. Try again ${when}.`);
  }
  if (!res.ok) {
    throw new CheckError("server", `The Checkify API returned an error (${res.status}). Try again in a minute.`);
  }
  return (await res.json()) as CheckResponse;
}

export type ExitStatus = "quoted" | "stable" | "no_route" | "not_quoted" | "quote_failed";

export interface WalletPnl {
  realizedUsd: number | null;
  unrealizedUsd: number | null;
  totalTokens: number | null;
  endpoint: string;
}

export interface PortfolioRow {
  mint: string;
  symbol: string | null;
  name: string | null;
  amount: number;
  raw: string;
  sellRaw: string;
  priceUsd: number;
  valueUsd: number;
  exit: { status: ExitStatus; returnUsd: number | null; lossPct: number | null; priceImpactPct: number | null };
  flag: "loss" | "cannot_sell" | null;
  lastCheck: { verdict: Verdict; sizeUsd: number; checkedAt: string } | null;
  pnl?: { realizedUsd: number | null; unrealizedUsd: number | null } | null;
}

export interface PortfolioResponse {
  owner: string;
  asOf: string;
  totals: { quotedValueUsd: number; exitUsd: number; lossPct: number | null; notQuotedValueUsd: number; notQuotedCount: number };
  pnl?: WalletPnl | null;
  sol: { amount: number; priceUsd: number | null; valueUsd: number | null } | null;
  rows: PortfolioRow[];
  others: { count: number; valueUsd: number };
  unpriced: { count: number; beyondPriceCap: number; mints: { mint: string; amount: number }[] };
  dustCount: number;
}

export const portfolioAvailable = !!API_URL;

export async function getPortfolio(owner: string): Promise<PortfolioResponse> {
  if (!isMint(owner)) {
    throw new CheckError("invalid", "That is not a Solana wallet address. Paste the 32 to 44 character address.");
  }
  if (!API_URL) throw new CheckError("server", "The portfolio check needs the live API. Run with VITE_API_URL set.");
  let res: Response;
  try {
    res = await fetch(`${API_URL}/portfolio?owner=${encodeURIComponent(owner)}`, { headers: { accept: "application/json" } });
  } catch {
    throw new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
  }
  if (res.status === 400) throw new CheckError("invalid", "That is not a valid Solana wallet address.");
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    const when = Number.isFinite(wait) && wait > 0 && wait < 120 ? `in ${wait} seconds` : "tomorrow";
    throw new CheckError("server", `Too many wallet checks from your connection. Try again ${when}.`);
  }
  if (!res.ok) throw new CheckError("server", "Could not load holdings or prices right now. Try again in a minute.");
  return (await res.json()) as PortfolioResponse;
}

export type BoardFilter = "all" | "fails" | "holds" | "caution" | "rwa" | "insufficient";

export interface BoardItem {
  mint: string;
  symbol: string | null;
  name: string | null;
  verdict: Verdict;
  confidence: string;
  sizeUsd: number;
  exitLossPct: number | null;
  exitOutUsd: number | null;
  curve?: { inUsd: number; lossPct: number }[] | null;
  reason: string | null;
  reasonSignal: string | null;
  checkedAt: string;
  rwaAssetType: string | null;
}

export interface BoardResponse {
  asOf: string;
  windowHours: number;
  filter: BoardFilter;
  total: number;
  items: BoardItem[];
}

const RWA_REASON = /tokenized ([^.]+?)\./;
const worstStatus = { holds: "pass", caution: "caution", fails: "fail", insufficient: "insufficient" } as const;

function mockBoardItem(ex: ExampleToken, r: CheckResponse): BoardItem {
  const top =
    r.verdict === "holds"
      ? undefined
      : r.signals.find((s) => s.status === worstStatus[r.verdict] && !defaultPolicy.contextOnlySignals.includes(s.id));
  const main = r.roundTrips?.find((t) => t.multiplier === 1);
  return {
    mint: ex.mint,
    symbol: ex.symbol,
    name: ex.name,
    verdict: r.verdict,
    confidence: r.confidence,
    sizeUsd: r.sizeUsd,
    exitLossPct: main?.lossPct ?? null,
    exitOutUsd: main?.outUsd ?? null,
    curve: r.roundTrips ? [...r.roundTrips].sort((a, b) => a.inUsd - b.inUsd).map((t) => ({ inUsd: t.inUsd, lossPct: t.lossPct })) : null,
    reason: top ? (top.reason.split(/(?<=\.)\s/)[0] ?? top.reason) : null,
    reasonSignal: top?.id ?? null,
    checkedAt: r.asOf,
    rwaAssetType: r.signals.find((s) => s.id === "authorities")?.reason.match(RWA_REASON)?.[1] ?? null,
  };
}

async function mockBoard(filter: BoardFilter, limit: number): Promise<BoardResponse> {
  const items = await Promise.all(
    examples.map(async (ex) => mockBoardItem(ex, await mocks[`./mocks/${ex.mint}.json`]!())),
  );
  const matching = items.filter((i) => (filter === "all" ? true : filter === "rwa" ? i.rwaAssetType !== null : i.verdict === filter));
  return { asOf: new Date().toISOString(), windowHours: 48, filter, total: matching.length, items: matching.slice(0, limit) };
}

export async function getBoard(filter: BoardFilter = "all", limit = 40): Promise<BoardResponse> {
  if (!API_URL) return mockBoard(filter, limit);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/board?filter=${filter}&limit=${limit}`, { headers: { accept: "application/json" } });
  } catch {
    throw new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
  }
  if (!res.ok) throw new CheckError("server", "Could not load the board right now. Try again in a minute.");
  return (await res.json()) as BoardResponse;
}

export interface PublicStats {
  totalChecks: number;
  distinctTokens: number;
  cohortTokens: number;
  labels: number;
  swapsBuilt: number;
  portfolioChecks: number;
  asOf: string;
}

export async function getStats(): Promise<PublicStats | null> {
  if (!API_URL) return null;
  try {
    const res = await fetch(`${API_URL}/stats`, { headers: { accept: "application/json" } });
    return res.ok ? ((await res.json()) as PublicStats) : null;
  } catch {
    return null;
  }
}

const EMPTY_BENCHMARK: BenchmarkReport = {
  cohorts: 0,
  labelled: 0,
  firstLabelsOn: "2026-12-04",
  heldOut: { confusion: null, falseHolds: null, upperBound95: null },
};

export async function getBenchmark(): Promise<BenchmarkReport> {
  if (!API_URL) return EMPTY_BENCHMARK;
  try {
    const res = await fetch(`${API_URL}/benchmark`, { headers: { accept: "application/json" } });
    return res.ok ? ((await res.json()) as BenchmarkReport) : EMPTY_BENCHMARK;
  } catch {
    return EMPTY_BENCHMARK;
  }
}

export interface HistoryPoint {
  checkedAt: string;
  sizeUsd: number;
  verdict: Verdict | null;
  source: "check" | "quote";
  exitLossPct: number | null;
  exitOutUsd: number | null;
}

export interface HistoryResponse {
  mint: string;
  asOf: string;
  windowDays: number;
  points: HistoryPoint[];
}

export async function getHistory(mint: string): Promise<HistoryResponse | null> {
  if (!API_URL) return null;
  try {
    const res = await fetch(`${API_URL}/history?mint=${encodeURIComponent(mint)}`, { headers: { accept: "application/json" } });
    return res.ok ? ((await res.json()) as HistoryResponse) : null;
  } catch {
    return null;
  }
}

export interface QuoteResponse {
  mint: string;
  sizeUsd: number;
  roundTrips: RoundTrip[] | null;
  quotedAt: string;
}

/** The round trips alone, ready in about a second, so the receipt can show before the full check. Null on any failure. */
export async function getQuote(mint: string, sizeUsd: number): Promise<QuoteResponse | null> {
  if (!API_URL || !isMint(mint)) return null;
  try {
    const res = await fetch(`${API_URL}/quote?mint=${encodeURIComponent(mint)}&size=${encodeURIComponent(String(sizeUsd))}`, {
      headers: { accept: "application/json" },
    });
    return res.ok ? ((await res.json()) as QuoteResponse) : null;
  } catch {
    return null;
  }
}
