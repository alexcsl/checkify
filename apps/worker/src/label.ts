import { classifyOutcome, drawdownWindow, liquidityChangePct, maxDrawdownPct } from "@checkify/bench/label";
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

async function getJson(f: typeof fetch, url: string, init?: RequestInit): Promise<any | null> {
  try {
    const res = await f(url, init);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const cg = (ctx: LabelContext, path: string) =>
  getJson(ctx.fetch, `${CG_BASE}${path}`, {
    headers: { "x-cg-pro-api-key": ctx.env.COINGECKO_API_KEY, accept: "application/json" },
  });

async function jupQuote(ctx: LabelContext, params: URLSearchParams): Promise<any | null> {
  const qs = params.toString();
  const lite = await getJson(ctx.fetch, `${JUP_LITE}?${qs}`);
  if (lite || !ctx.env.JUPITER_API_KEY) return lite;
  return getJson(ctx.fetch, `${JUP_PRO}?${qs}`, { headers: { "x-api-key": ctx.env.JUPITER_API_KEY } });
}

export async function roundTripLossPct(ctx: LabelContext, mint: string, sizeUsd: number): Promise<number | null> {
  const buy = await jupQuote(ctx, new URLSearchParams({
    inputMint: USDC, outputMint: mint, amount: String(Math.round(sizeUsd * 1e6)), slippageBps: "50", swapMode: "ExactIn",
  }));
  const buyOut = buy?.outAmount;
  if (!buyOut || buyOut === "0") return null;
  const sell = await jupQuote(ctx, new URLSearchParams({
    inputMint: mint, outputMint: USDC, amount: String(buyOut), slippageBps: "50", swapMode: "ExactIn",
  }));
  const out = Number(sell?.outAmount);
  if (!Number.isFinite(out) || sell?.outAmount === undefined) return null;
  return ((sizeUsd - out / 1e6) / sizeUsd) * 100;
}

async function drawdownOf(ctx: LabelContext, c: PendingCheck): Promise<number | null> {
  if (!c.topPoolAddress || !c.priceUsd) return null;
  const cohortMs = Date.parse(c.createdAt);
  const { endSec } = drawdownWindow(cohortMs);
  const json = await cg(
    ctx,
    `/pools/${c.topPoolAddress}/ohlcv/hour?aggregate=1&before_timestamp=${endSec + 3600}&limit=48&currency=usd&token=${c.mint}`,
  );
  return maxDrawdownPct(json?.data?.attributes?.ohlcv_list, cohortMs, c.priceUsd);
}

async function liquidityOf(ctx: LabelContext, c: PendingCheck): Promise<number | null> {
  if (!c.topPoolAddress || !c.topPoolReserveUsd) return null;
  const json = await cg(ctx, `/pools/${c.topPoolAddress}`);
  return liquidityChangePct(c.topPoolReserveUsd, Number(json?.data?.attributes?.reserve_in_usd));
}

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

export async function runLabelling(ctx: LabelContext): Promise<LabelRun> {
  const nowMs = ctx.now();
  const pending = await ctx.repo.listUnlabelled(
    new Date(nowMs - MIN_AGE_MS).toISOString(),
    new Date(nowMs - MAX_AGE_MS).toISOString(),
    ctx.limit ?? MAX_LABELS_PER_RUN,
  );
  const run: LabelRun = { considered: pending.length, good: 0, bad: 0, pending: 0 };
  for (const c of pending) {
    const [drawdown, loss, liq] = await Promise.all([
      drawdownOf(ctx, c),
      roundTripLossPct(ctx, c.mint, c.sizeUsd),
      liquidityOf(ctx, c),
    ]);
    const { label, reasons } = classifyOutcome({ maxDrawdownPct: drawdown, roundTripLossPct: loss, liquidityChangePct: liq });
    if (label === "unknown") {
      run.pending++;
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
