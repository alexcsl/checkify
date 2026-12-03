import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { CG_NET, createClient, loadEnv, repoRoot, type Env } from "../src/client.ts";
import type { CohortEntry, OutcomeLabelRecord } from "../src/types.ts";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const HOUR = 3600;
const DAY_MS = 86_400_000;

const env = loadEnv();
const client = createClient(env);

async function jupQuote(env: Env, params: URLSearchParams): Promise<any | null> {
  const qs = params.toString();
  const attempts: [string, Record<string, string>][] = [["https://lite-api.jup.ag/swap/v1/quote", {}]];
  if (env.jupKey) attempts.push(["https://api.jup.ag/swap/v1/quote", { "x-api-key": env.jupKey }]);
  for (const [url, headers] of attempts) {
    try {
      const res = await client.fetch(`${url}?${qs}`, { headers });
      if (res.ok) return await res.json();
    } catch {}
  }
  return null;
}

async function roundTripLossPct(mint: string, sizeUsd: number): Promise<number | null> {
  const buy = await jupQuote(env, new URLSearchParams({
    inputMint: USDC, outputMint: mint, amount: String(Math.round(sizeUsd * 1e6)), slippageBps: "50", swapMode: "ExactIn",
  }));
  const buyOut = buy?.outAmount;
  if (!buyOut || buyOut === "0") return null;
  const sell = await jupQuote(env, new URLSearchParams({
    inputMint: mint, outputMint: USDC, amount: String(buyOut), slippageBps: "50", swapMode: "ExactIn",
  }));
  const out = Number(sell?.outAmount);
  if (!Number.isFinite(out) || sell?.outAmount === undefined) return null;
  return ((sizeUsd - out / 1e6) / sizeUsd) * 100;
}

async function maxDrawdownPct(entry: CohortEntry): Promise<number | null> {
  if (!entry.topPool || !entry.entryPriceUsd) return null;
  const startSec = Math.ceil(Date.parse(entry.cohortAt) / 1000 / HOUR) * HOUR;
  const endSec = Math.floor(Date.parse(entry.cohortAt) / 1000) + 24 * HOUR;
  const json = await client.cgJson(
    `${CG_NET}/pools/${entry.topPool}/ohlcv/hour?aggregate=1&before_timestamp=${endSec + HOUR}&limit=48&currency=usd&token=${entry.mint}`,
  );
  const list = json?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return null;
  const lows = list
    .filter((c: unknown[]) => Number(c[0]) >= startSec && Number(c[0]) <= endSec)
    .map((c: unknown[]) => Number(c[3]))
    .filter((v: number) => Number.isFinite(v) && v > 0);
  if (lows.length < 12) return null;
  const min = Math.min(...lows);
  return Math.max(0, ((entry.entryPriceUsd - min) / entry.entryPriceUsd) * 100);
}

async function liquidityChangePct(entry: CohortEntry): Promise<number | null> {
  const before = entry.snapshot.pools[0]?.reserveUsd;
  if (!entry.topPool || !before) return null;
  const json = await client.cgJson(`${CG_NET}/pools/${entry.topPool}`);
  const after = Number(json?.data?.attributes?.reserve_in_usd);
  if (!Number.isFinite(after)) return null;
  return ((after - before) / before) * 100;
}

async function labelEntry(entry: CohortEntry): Promise<OutcomeLabelRecord> {
  const [maxDrawdown, loss, liq] = await Promise.all([
    maxDrawdownPct(entry),
    roundTripLossPct(entry.mint, entry.sizeUsd),
    liquidityChangePct(entry),
  ]);
  const reasons: string[] = [];
  if (maxDrawdown !== null && maxDrawdown > 50) reasons.push(`drawdown ${maxDrawdown.toFixed(1)}% > 50%`);
  if (loss !== null && loss > 15) reasons.push(`round-trip loss ${loss.toFixed(1)}% > 15%`);
  if (liq !== null && liq < -70) reasons.push(`liquidity ${liq.toFixed(1)}% < -70%`);
  const complete = maxDrawdown !== null && loss !== null && liq !== null;
  const label = reasons.length ? "bad" : complete ? "ok" : "unknown";
  if (label === "unknown") {
    if (maxDrawdown === null) reasons.push("drawdown missing");
    if (loss === null) reasons.push("round-trip missing");
    if (liq === null) reasons.push("liquidity missing");
  }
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
