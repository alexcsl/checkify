import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CG_BASE, CG_NET, createClient, loadEnv, repoRoot, type Env } from "../src/client.ts";
import { classifyOutcome, drawdownWindow, liquidityChangePct, maxDrawdownPct, ohlcvQuery } from "../src/label.ts";
import type { CohortEntry, OutcomeLabelRecord } from "../src/types.ts";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const DAY_MS = 86_400_000;

const env = loadEnv();
const client = createClient(env);

async function jupQuote(env: Env, params: URLSearchParams): Promise<{ json: any | null; noRoute: boolean }> {
  const qs = params.toString();
  const attempts: [string, Record<string, string>][] = [["https://lite-api.jup.ag/swap/v1/quote", {}]];
  if (env.jupKey) attempts.push(["https://api.jup.ag/swap/v1/quote", { "x-api-key": env.jupKey }]);
  let noRoute = false;
  for (const [url, headers] of attempts) {
    try {
      const res = await client.fetch(`${url}?${qs}`, { headers });
      if (res.ok) return { json: await res.json(), noRoute: false };
      noRoute = res.status === 400 || res.status === 404;
    } catch {
      noRoute = false;
    }
  }
  return { json: null, noRoute };
}

async function roundTrip(mint: string, sizeUsd: number): Promise<{ lossPct: number | null; buyRoute: boolean | null }> {
  const buy = await jupQuote(env, new URLSearchParams({
    inputMint: USDC, outputMint: mint, amount: String(Math.round(sizeUsd * 1e6)), slippageBps: "50", swapMode: "ExactIn",
  }));
  const buyOut = buy.json?.outAmount;
  if (!buyOut || buyOut === "0") return { lossPct: null, buyRoute: buy.json || buy.noRoute ? false : null };
  const sell = await jupQuote(env, new URLSearchParams({
    inputMint: mint, outputMint: USDC, amount: String(buyOut), slippageBps: "50", swapMode: "ExactIn",
  }));
  const out = Number(sell.json?.outAmount);
  if (!Number.isFinite(out) || sell.json?.outAmount === undefined) return { lossPct: null, buyRoute: true };
  return { lossPct: ((sizeUsd - out / 1e6) / sizeUsd) * 100, buyRoute: true };
}

async function drawdownOf(entry: CohortEntry): Promise<number | null> {
  if (!entry.topPool || !entry.entryPriceUsd) return null;
  const { endSec } = drawdownWindow(Date.parse(entry.cohortAt));
  const json = await client.cgJson(`${CG_NET}/pools/${entry.topPool}/ohlcv/hour?${ohlcvQuery(endSec, entry.mint)}`);
  return maxDrawdownPct(json?.data?.attributes?.ohlcv_list, Date.parse(entry.cohortAt), entry.entryPriceUsd);
}

async function liquidityOf(entry: CohortEntry): Promise<{ pct: number | null; poolGone: boolean }> {
  const before = entry.snapshot.pools[0]?.reserveUsd;
  if (!entry.topPool || !before) return { pct: null, poolGone: false };
  try {
    const res = await client.fetch(`${CG_BASE}${CG_NET}/pools/${entry.topPool}`, {
      headers: { "x-cg-pro-api-key": env.cgKey, accept: "application/json" },
    });
    const json = res.ok ? await res.json() : null;
    return { pct: liquidityChangePct(before, Number(json?.data?.attributes?.reserve_in_usd)), poolGone: res.status === 404 };
  } catch {
    return { pct: null, poolGone: false };
  }
}

async function labelEntry(entry: CohortEntry): Promise<OutcomeLabelRecord> {
  const [maxDrawdown, trip, pool] = await Promise.all([
    drawdownOf(entry),
    roundTrip(entry.mint, entry.sizeUsd),
    liquidityOf(entry),
  ]);
  const loss = trip.lossPct;
  const liq = pool.pct;
  const { label, reasons } = classifyOutcome({
    maxDrawdownPct: maxDrawdown, roundTripLossPct: loss, liquidityChangePct: liq, buyRoute: trip.buyRoute, poolGone: pool.poolGone,
  });
  const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
  return {
    mint: entry.mint,
    cohortAt: entry.cohortAt,
    labelledAt: new Date().toISOString(),
    label,
    maxDrawdownPct: r1(maxDrawdown),
    roundTripLossPct: r1(loss),
    liquidityChangePct: r1(liq),
    reasons,
  };
}

const cohortsDir = resolve(repoRoot, "bench", "cohorts");
if (!existsSync(cohortsDir)) {
  console.log("no cohorts yet");
  process.exit(0);
}
const counts = { bad: 0, ok: 0, unknown: 0, pending: 0, skipped: 0 };
for (const dir of readdirSync(cohortsDir).sort()) {
  const full = resolve(cohortsDir, dir);
  let files: string[];
  try {
    files = readdirSync(full).filter((f) => f.endsWith(".json") && !f.startsWith("_") && !f.endsWith(".label.json"));
  } catch {
    continue;
  }
  for (const f of files) {
    const labelPath = resolve(full, f.replace(/\.json$/, ".label.json"));
    if (existsSync(labelPath)) {
      counts.skipped++;
      continue;
    }
    const entry = JSON.parse(readFileSync(resolve(full, f), "utf8")) as CohortEntry;
    if (Date.now() - Date.parse(entry.cohortAt) < DAY_MS) {
      counts.pending++;
      continue;
    }
    const record = await labelEntry(entry);
    writeFileSync(labelPath, JSON.stringify(record, null, 2));
    counts[record.label]++;
  }
}
console.log(JSON.stringify({ ...counts, coingeckoCalls: client.cgCalls() }));
