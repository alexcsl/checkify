import { classifyOutcome, drawdownWindow, liquidityChangePct, maxDrawdownPct, ohlcvQuery } from "@checkify/bench/label";
import type { Env } from "./env.ts";
import type { PendingCheck, Repo } from "./repo.ts";

const CG_BASE = "https://pro-api.coingecko.com/api/v3/onchain/networks/solana";
const JUP_LITE = "https://lite-api.jup.ag/swap/v1/quote";
const JUP_PRO = "https://api.jup.ag/swap/v1/quote";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const HOUR_MS = 3_600_000;
export const MIN_AGE_MS = 24 * HOUR_MS;
export const MAX_AGE_MS = 48 * HOUR_MS;
export const MAX_LABELS_PER_RUN = 10;
export const LABEL_RETRY_MS = 4 * HOUR_MS;
export const LABEL_FETCH_BUDGET = 40;
export const LABEL_FETCH_TIMEOUT_MS = 8000;

export interface LabelContext {
  env: Pick<Env, "COINGECKO_API_KEY" | "JUPITER_API_KEY">;
  repo: Repo;
  fetch: typeof fetch;
  now: () => number;
  limit?: number;
}

export interface LabelRun {
  considered: number;
  good: number;
  bad: number;
  pending: number;
}

interface Fetched {
  status: number;
  json: any | null;
}

async function fetchJson(f: typeof fetch, url: string, init?: RequestInit): Promise<Fetched> {
  try {
    const res = await f(url, { ...init, signal: AbortSignal.timeout(LABEL_FETCH_TIMEOUT_MS) });
    return { status: res.status, json: res.ok ? await res.json() : null };
  } catch {
    return { status: 0, json: null };
  }
}

const cg = (ctx: LabelContext, path: string) =>
  fetchJson(ctx.fetch, `${CG_BASE}${path}`, {
    headers: { "x-cg-pro-api-key": ctx.env.COINGECKO_API_KEY, accept: "application/json" },
  });

async function jupQuote(ctx: LabelContext, params: URLSearchParams): Promise<Fetched> {
  const qs = params.toString();
  const lite = await fetchJson(ctx.fetch, `${JUP_LITE}?${qs}`);
  if (lite.json || !ctx.env.JUPITER_API_KEY) return lite;
  return fetchJson(ctx.fetch, `${JUP_PRO}?${qs}`, { headers: { "x-api-key": ctx.env.JUPITER_API_KEY } });
}

export interface RoundTrip {
  lossPct: number | null;
  buyRoute: boolean | null;
}

const noRoute = (r: Fetched) => r.status === 400 || r.status === 404;

export async function roundTrip(ctx: LabelContext, mint: string, sizeUsd: number): Promise<RoundTrip> {
  const buy = await jupQuote(ctx, new URLSearchParams({
    inputMint: USDC, outputMint: mint, amount: String(Math.round(sizeUsd * 1e6)), slippageBps: "50", swapMode: "ExactIn",
  }));
  const buyOut = buy.json?.outAmount;
  if (!buyOut || buyOut === "0") return { lossPct: null, buyRoute: buy.json || noRoute(buy) ? false : null };
  const sell = await jupQuote(ctx, new URLSearchParams({
    inputMint: mint, outputMint: USDC, amount: String(buyOut), slippageBps: "50", swapMode: "ExactIn",
  }));
  const out = Number(sell.json?.outAmount);
  if (!Number.isFinite(out) || sell.json?.outAmount === undefined) return { lossPct: null, buyRoute: true };
  return { lossPct: ((sizeUsd - out / 1e6) / sizeUsd) * 100, buyRoute: true };
}

async function drawdownOf(ctx: LabelContext, c: PendingCheck): Promise<number | null> {
  if (!c.topPoolAddress || !c.priceUsd) return null;
  const cohortMs = Date.parse(c.createdAt);
  const { endSec } = drawdownWindow(cohortMs);
  const { json } = await cg(ctx, `/pools/${c.topPoolAddress}/ohlcv/hour?${ohlcvQuery(endSec, c.mint)}`);
  return maxDrawdownPct(json?.data?.attributes?.ohlcv_list, cohortMs, c.priceUsd);
}

async function liquidityOf(ctx: LabelContext, c: PendingCheck): Promise<{ pct: number | null; poolGone: boolean }> {
  if (!c.topPoolAddress || !c.topPoolReserveUsd) return { pct: null, poolGone: false };
  const { status, json } = await cg(ctx, `/pools/${c.topPoolAddress}`);
  return {
    pct: liquidityChangePct(c.topPoolReserveUsd, Number(json?.data?.attributes?.reserve_in_usd)),
    poolGone: status === 404,
  };
}

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

export async function runLabelling(ctx: LabelContext): Promise<LabelRun> {
  const nowMs = ctx.now();
  const pending = await ctx.repo.listLabelDue(
    new Date(nowMs - MIN_AGE_MS).toISOString(),
    new Date(nowMs - MAX_AGE_MS).toISOString(),
    new Date(nowMs - LABEL_RETRY_MS).toISOString(),
    ctx.limit ?? MAX_LABELS_PER_RUN,
  );
  const run: LabelRun = { considered: 0, good: 0, bad: 0, pending: 0 };
  let fetches = 0;
  const worstPerCheck = ctx.env.JUPITER_API_KEY ? 6 : 4;
  const upstream = ctx.fetch;
  const counted: LabelContext = {
    ...ctx,
    fetch: (input, init) => {
      fetches++;
      return upstream(input, init);
    },
  };
  for (const c of pending) {
    if (fetches + worstPerCheck > LABEL_FETCH_BUDGET) break;
    run.considered++;
    const [drawdown, trip, pool] = await Promise.all([
      drawdownOf(counted, c),
      roundTrip(counted, c.mint, c.sizeUsd),
      liquidityOf(counted, c),
    ]);
    const loss = trip.lossPct;
    const liq = pool.pct;
    const { label, reasons } = classifyOutcome({
      maxDrawdownPct: drawdown, roundTripLossPct: loss, liquidityChangePct: liq, buyRoute: trip.buyRoute, poolGone: pool.poolGone,
    });
    if (label === "unknown") {
      run.pending++;
      await ctx.repo.recordLabelAttempt(c.id, new Date(ctx.now()).toISOString());
      continue;
    }
    await ctx.repo.insertLabel({
      checkId: c.id,
      labelledAt: new Date(ctx.now()).toISOString(),
      label: label === "bad" ? "bad" : "good",
      drawdownPct: r1(drawdown),
      liquidityChangePct: r1(liq),
      detailsJson: JSON.stringify({ roundTripLossPct: r1(loss), reasons }),
    });
    if (label === "bad") run.bad++;
    else run.good++;
  }
  return run;
}
