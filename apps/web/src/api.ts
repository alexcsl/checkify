import { defaultPolicy, type CheckResult, type RoundTrip, type Verdict } from "@checkify/core";
import mockIndex from "./mocks/index.json";
import { isQuoted, sizeError } from "./format.ts";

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

export interface Outcome {
  good: number;
  bad: number;
}

export interface ConfusionMatrix {
  holds: Outcome;
  caution: Outcome;
  fails: Outcome;
  insufficient: Outcome;
}

export type BadRule = "drawdown" | "roundTrip" | "liquidity" | "deadToken";

export interface BenchmarkSection {
  policyVersion: string | null;
  labelled: number;
  bad: number;
  baseRate: number | null;
  confusion: ConfusionMatrix | null;
  decidedBy: Record<Verdict, { exitCost: Outcome; otherSignals: Outcome }> | null;
  badRules: Record<BadRule, { fired: number; only: number }>;
  withoutRoundTrip?: { bad: number; baseRate: number | null; confusion: ConfusionMatrix | null };
  holdsLabelled: number;
  falseHolds: number | null;
  upperBound95: number | null;
}

export interface BenchmarkReport {
  days: number;
  cohorts: number;
  tokensSampled: number;
  labelled: number;
  expiredUnlabelled: number;
  firstLabelsOn: string;
  currentPolicyVersion: string | null;
  current: BenchmarkSection | null;
  allVersions: BenchmarkSection;
  heldOut: BenchmarkSection;
  policyVersions: { version: string; labelled: number; heldOutLabelled: number; heldOutBad: number }[];
}

export class CheckError extends Error {
  readonly kind: "invalid" | "not_found" | "network" | "server" | "timeout" | "cancelled";
  constructor(kind: CheckError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

export const CHECK_TIMEOUT_MS = 25_000;

/** An abort signal that fires when `parent` aborts or after `timeoutMs`, and the CheckError that explains which. */
export function withDeadline(parent: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    error(): CheckError | null {
      if (timedOut) return new CheckError("timeout", "No verdict yet.");
      if (parent?.aborted) return new CheckError("cancelled", "Check cancelled.");
      return null;
    },
    clear() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onAbort);
    },
  };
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

async function readErrorBody(res: Response): Promise<{ error?: string; message?: string } | null> {
  try {
    return (await res.json()) as { error?: string; message?: string };
  } catch {
    return null;
  }
}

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
  if (res.status === 403) {
    const body = await readErrorBody(res);
    throw new CheckError("invalid", body?.message || "This token cannot be bought through Checkify.");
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
const MINT_URL_PATTERN = /(pump\.fun\/(coin\/)?|birdeye\.so\/token\/|solscan\.io\/token\/|gmgn\.ai\/(sol\/)?token\/|jup\.ag\/)/i;

export function isMint(value: string): boolean {
  return MINT_PATTERN.test(value);
}

export interface ResolveMatch {
  mint: string;
  symbol: string | null;
  name: string | null;
  reserveUsd: number | null;
  dex: string | null;
  listed?: boolean;
}

export type ResolveResult = { kind: "mint"; mint: string } | { kind: "matches"; matches: ResolveMatch[] };

/** Turns a link, pool address, ticker or name into a mint, or a short list of candidates to pick from. */
export async function resolveToken(q: string): Promise<ResolveResult> {
  const query = q.trim();
  if (isMint(query)) return { kind: "mint", mint: query };
  if (!query) throw new CheckError("invalid", "Paste a token mint, a pump.fun or DexScreener link, or a ticker.");
  if (!API_URL) {
    const lower = query.toLowerCase().replace(/^\$/, "");
    const hit = examples.find((ex) => query.includes(ex.mint) || ex.symbol.replace(/^\$/, "").toLowerCase() === lower);
    if (hit) return { kind: "mint", mint: hit.mint };
    throw new CheckError("not_found", "Demo mode only knows the example tokens below. Pick one of them.");
  }
  const found = query.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)?.find(isMint);
  const embedded = found && MINT_URL_PATTERN.test(query) ? found : undefined;
  const linkError = () => new CheckError("not_found", "Could not look up that link right now. Paste the token mint instead.");
  let res: Response;
  try {
    res = await fetch(`${API_URL}/resolve?q=${encodeURIComponent(query)}`, { headers: { accept: "application/json" } });
  } catch {
    if (embedded) return { kind: "mint", mint: embedded };
    if (found) throw linkError();
    throw new CheckError("network", "Could not look up that token right now. Paste the mint address instead.");
  }
  if (res.status === 400) {
    throw new CheckError("invalid", "Checkify could not read that. Paste a token mint, a pump.fun or DexScreener link, or a ticker.");
  }
  if (res.status === 404) {
    if (embedded) return { kind: "mint", mint: embedded };
    if (found) throw linkError();
    throw new CheckError("not_found", "No Solana token matched that. Try pasting the mint address from the token page.");
  }
  if (res.status === 429) throw new CheckError("server", "Too many lookups right now. Try again in a minute.");
  if (!res.ok && embedded) return { kind: "mint", mint: embedded };
  if (!res.ok && found) throw linkError();
  if (!res.ok) throw new CheckError("server", "Could not look up that token right now. Paste the mint address instead.");
  const body = (await res.json()) as { mint?: string; via?: "mint" | "pool"; matches?: ResolveMatch[] };
  if (body.mint && isMint(body.mint)) return { kind: "mint", mint: body.mint };
  const matches = (body.matches ?? []).filter((m) => isMint(m.mint));
  if (matches.length === 1) return { kind: "mint", mint: matches[0]!.mint };
  if (matches.length === 0) throw new CheckError("not_found", "No Solana token matched that. Try pasting the mint address from the token page.");
  return { kind: "matches", matches };
}

export async function checkToken(
  mint: string,
  sizeUsd: number,
  { signal, timeoutMs = CHECK_TIMEOUT_MS }: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<CheckResponse> {
  if (!isMint(mint)) {
    throw new CheckError("invalid", "That is not a Solana mint address. Paste the 32 to 44 character address of the token.");
  }
  const badSize = sizeError(sizeUsd);
  if (badSize) throw new CheckError("invalid", badSize);

  if (!API_URL) {
    const load = mocks[`./mocks/${mint}.json`];
    if (!load) {
      throw new CheckError(
        "not_found",
        "This preview only has recorded data for the example tokens below. Pick one of them.",
      );
    }
    return load();
  }

  const url = `${API_URL}/check?mint=${encodeURIComponent(mint)}&size=${encodeURIComponent(String(sizeUsd))}`;
  const deadline = withDeadline(signal, timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(url, { headers: { accept: "application/json" }, signal: deadline.signal });
    } catch {
      throw deadline.error() ?? new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
    }
    if (res.status === 404) {
      throw new CheckError("not_found", "No pools were found for this mint on Solana.");
    }
    if (res.status === 422) {
      const body = await readErrorBody(res);
      throw new CheckError("invalid", body?.message || "This token is a base asset and does not need an exit check.");
    }
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after"));
      const when = Number.isFinite(wait) && wait > 0 && wait < 120 ? `in ${wait} seconds` : "later";
      throw new CheckError("server", `Too many checks right now. Try again ${when}.`);
    }
    if (!res.ok) {
      throw new CheckError("server", `The Checkify API returned an error (${res.status}). Try again in a minute.`);
    }
    try {
      return (await res.json()) as CheckResponse;
    } catch (err) {
      throw deadline.error() ?? err;
    }
  } finally {
    deadline.clear();
  }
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
  flag: "loss" | "cannot_sell" | "frozen" | null;
  frozen?: boolean;
  lastCheck: { verdict: Verdict; sizeUsd: number; checkedAt: string } | null;
  pnl?: { realizedUsd: number | null; unrealizedUsd: number | null } | null;
  baseAsset?: "SOL" | "USDC" | "USDT";
}

const BASE_MINTS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export function isBaseAsset(row: Pick<PortfolioRow, "mint" | "baseAsset">): boolean {
  return Boolean(row.baseAsset) || BASE_MINTS.has(row.mint);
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
  if (!API_URL) throw new CheckError("server", "Wallet checks are not available in this preview.");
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
  exitSellLimit?: "exceeds_depth";
  curve?: { inUsd: number; lossPct: number; outUsd?: number }[] | null;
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
    exitSellLimit: main?.sellLimit,
    curve: r.roundTrips
      ? r.roundTrips
          .filter(isQuoted)
          .sort((a, b) => a.inUsd - b.inUsd)
          .map((t) => ({ inUsd: t.inUsd, lossPct: t.lossPct, outUsd: t.outUsd }))
      : null,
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

const emptySection = (policyVersion: string | null = null): BenchmarkSection => ({
  policyVersion,
  labelled: 0,
  bad: 0,
  baseRate: null,
  confusion: null,
  decidedBy: null,
  badRules: { drawdown: { fired: 0, only: 0 }, roundTrip: { fired: 0, only: 0 }, liquidity: { fired: 0, only: 0 }, deadToken: { fired: 0, only: 0 } },
  holdsLabelled: 0,
  falseHolds: null,
  upperBound95: null,
});

const EMPTY_BENCHMARK: BenchmarkReport = {
  days: 0,
  cohorts: 0,
  tokensSampled: 0,
  labelled: 0,
  expiredUnlabelled: 0,
  firstLabelsOn: "2026-12-04",
  currentPolicyVersion: null,
  current: null,
  allVersions: emptySection(),
  heldOut: emptySection(),
  policyVersions: [],
};

function normalizeBenchmark(raw: any): BenchmarkReport {
  const legacy = raw?.heldOut;
  const confusion: ConfusionMatrix | null = legacy?.confusion ?? null;
  const cells = confusion ? Object.values(confusion) : [];
  const labelled = cells.reduce((sum, o) => sum + o.good + o.bad, 0);
  const bad = cells.reduce((sum, o) => sum + o.bad, 0);
  const allVersions: BenchmarkSection = raw?.allVersions ?? {
    ...emptySection(),
    labelled: legacy?.labelled ?? labelled,
    bad: legacy?.bad ?? bad,
    baseRate: legacy?.baseRate ?? (labelled > 0 ? bad / labelled : null),
    confusion,
    holdsLabelled: legacy?.holdsLabelled ?? (confusion ? confusion.holds.good + confusion.holds.bad : 0),
    falseHolds: legacy?.falseHolds ?? null,
    upperBound95: legacy?.upperBound95 ?? null,
  };
  return {
    ...EMPTY_BENCHMARK,
    ...raw,
    days: raw?.days ?? raw?.cohorts ?? 0,
    allVersions,
    heldOut: allVersions,
    current: raw?.current ?? null,
    policyVersions: Array.isArray(raw?.policyVersions) ? raw.policyVersions : [],
  };
}

export async function getBenchmark(): Promise<BenchmarkReport> {
  if (!API_URL) return EMPTY_BENCHMARK;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/benchmark`, { headers: { accept: "application/json" } });
  } catch {
    throw new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
  }
  if (!res.ok) throw new CheckError("server", "Could not load the benchmark report right now. Try again in a minute.");
  return normalizeBenchmark(await res.json());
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
  let res: Response;
  try {
    res = await fetch(`${API_URL}/history?mint=${encodeURIComponent(mint)}`, { headers: { accept: "application/json" } });
  } catch {
    throw new CheckError("network", "Could not reach the Checkify API. Check your connection and try again.");
  }
  if (!res.ok) throw new CheckError("server", "Could not load the exit history right now. Try again in a minute.");
  return (await res.json()) as HistoryResponse;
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
  let res: Response;
  try {
    res = await fetch(`${API_URL}/quote?mint=${encodeURIComponent(mint)}&size=${encodeURIComponent(String(sizeUsd))}`, {
      headers: { accept: "application/json" },
    });
  } catch {
    return null;
  }
  if (res.status === 422) {
    const body = await readErrorBody(res);
    if (body?.error === "base_asset" || body?.message) {
      throw new CheckError("invalid", body.message || "This token is a base asset and does not need an exit check.");
    }
    return null;
  }
  if (!res.ok) return null;
  try {
    return (await res.json()) as QuoteResponse;
  } catch {
    return null;
  }
}
