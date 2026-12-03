import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { score } from "@checkify/core";
import { fetchSnapshot } from "@checkify/data";
import { CG_NET, createClient, loadEnv, repoRoot } from "../src/client.ts";
import type { CohortEntry } from "../src/types.ts";

const SIZE_USD = 500;
const TARGET = Number(process.argv.find((a) => a.startsWith("--target="))?.slice(9) ?? 80);
const CALL_BUDGET = 1000;
const EXCLUDED = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);
const STABLE_SYMBOL = /usd|eur|dai|^usd/i;

const LIQ_TIERS = [
  { name: "liq<50k", min: 3_000, max: 50_000 },
  { name: "liq50k-500k", min: 50_000, max: 500_000 },
  { name: "liq>500k", min: 500_000, max: Infinity },
] as const;
const AGE_TIERS = [
  { name: "age1h-24h", minH: 1, maxH: 24 },
  { name: "age1d-7d", minH: 24, maxH: 168 },
  { name: "age>7d", minH: 168, maxH: Infinity },
] as const;

interface Candidate {
  mint: string;
  pool: string;
  symbol: string;
  reserveUsd: number;
  ageHours: number;
  volume24h: number;
  source: string;
}

const strata = LIQ_TIERS.flatMap((l) => AGE_TIERS.map((a) => ({ name: `${l.name}|${a.name}`, l, a })));

function parseCandidates(json: any, source: string, now: number): Candidate[] {
  const out: Candidate[] = [];
  for (const p of Array.isArray(json?.data) ? json.data : []) {
    const a = p?.attributes;
    const baseId = String(p?.relationships?.base_token?.data?.id ?? "").replace(/^solana_/, "");
    const quoteId = String(p?.relationships?.quote_token?.data?.id ?? "").replace(/^solana_/, "");
    const [baseSym = "", quoteSym = ""] = String(a?.name ?? "").split(" / ");
    const useQuote = EXCLUDED.has(baseId);
    const mint = useQuote ? quoteId : baseId;
    const symbol = (useQuote ? quoteSym : baseSym).replace(/\s+\d+(\.\d+)?%$/, "");
    const price = Number(useQuote ? a?.quote_token_price_usd : a?.base_token_price_usd);
    const reserve = Number(a?.reserve_in_usd);
    const created = Date.parse(a?.pool_created_at ?? "");
    if (!mint || EXCLUDED.has(mint) || !Number.isFinite(reserve) || !Number.isFinite(created) || !a?.address) continue;
    if (STABLE_SYMBOL.test(symbol) || (price > 0.95 && price < 1.05 && /usd|eur/i.test(String(a?.name)))) continue;
    out.push({
      mint,
      pool: a.address,
      symbol,
      reserveUsd: reserve,
      ageHours: (now - created) / 3_600_000,
      volume24h: Number(a?.volume_usd?.h24) || 0,
      source,
    });
  }
  return out;
}

function stratumOf(c: Candidate): string | null {
  const l = LIQ_TIERS.find((t) => c.reserveUsd >= t.min && c.reserveUsd < t.max);
  const a = AGE_TIERS.find((t) => c.ageHours >= t.minH && c.ageHours < t.maxH);
  return l && a ? `${l.name}|${a.name}` : null;
}

const env = loadEnv();
const client = createClient(env);
const now = Date.now();
const cohortAt = new Date(now).toISOString();
const dirName = `${cohortAt.slice(0, 10)}-${cohortAt.slice(11, 13)}${cohortAt.slice(14, 16)}`;
const outDir = resolve(repoRoot, "bench", "cohorts", dirName);

const pool = new Map<string, Candidate[]>();
const add = (cs: Candidate[]) => {
  for (const c of cs) {
    const key = stratumOf(c);
    if (!key) continue;
    const list = pool.get(key) ?? [];
    list.push(c);
    pool.set(key, list);
  }
};

for (const s of strata) {
  const q = new URLSearchParams({
    networks: "solana",
    sort: "h24_volume_usd_desc",
    reserve_in_usd_min: String(s.l.min),
    pool_created_hour_min: String(s.a.minH),
  });
  if (Number.isFinite(s.l.max)) q.set("reserve_in_usd_max", String(s.l.max));
  if (Number.isFinite(s.a.maxH)) q.set("pool_created_hour_max", String(s.a.maxH));
  for (const page of [1, 2]) {
    q.set("page", String(page));
    add(parseCandidates(await client.cgJson(`/onchain/pools/megafilter?${q}`), "megafilter", now));
  }
}
for (const page of [1, 2, 3]) add(parseCandidates(await client.cgJson(`${CG_NET}/new_pools?page=${page}`), "new_pools", now));
for (const page of [1, 2]) {
  add(parseCandidates(await client.cgJson(`${CG_NET}/trending_pools?page=${page}&duration=24h`), "trending_pools", now));
  add(parseCandidates(await client.cgJson(`${CG_NET}/pools?page=${page}&sort=h24_volume_usd_desc`), "top_pools", now));
}
const discoveryCalls = client.cgCalls();

const perStratum = Math.ceil(TARGET / strata.length);
const chosen: { c: Candidate; stratum: string }[] = [];
const seen = new Set<string>();
const leftovers: { c: Candidate; stratum: string }[] = [];
for (const s of strata) {
  const list = (pool.get(s.name) ?? []).slice();
  const bySource = new Map<string, Candidate[]>();
  for (const c of list) bySource.set(c.source, [...(bySource.get(c.source) ?? []), c]);
  const queues = [...bySource.values()];
  const ordered: Candidate[] = [];
  while (queues.some((q) => q.length)) for (const q of queues) { const n = q.shift(); if (n) ordered.push(n); }
  let taken = 0;
  for (const c of ordered) {
    if (seen.has(c.mint)) continue;
    if (taken < perStratum) {
      seen.add(c.mint);
      chosen.push({ c, stratum: s.name });
      taken++;
    } else leftovers.push({ c, stratum: s.name });
  }
}
for (const l of leftovers) {
  if (chosen.length >= TARGET) break;
  if (seen.has(l.c.mint)) continue;
  seen.add(l.c.mint);
  chosen.push(l);
}
chosen.splice(TARGET);

mkdirSync(outDir, { recursive: true });
const verdicts: Record<string, number> = {};
const strataCounts: Record<string, number> = {};
let written = 0;
for (const { c, stratum } of chosen) {
  if (client.cgCalls() + 8 > CALL_BUDGET) {
    console.error("call budget reached, stopping");
    break;
  }
  try {
    const snapshot = await fetchSnapshot(c.mint, SIZE_USD, {
      cgKey: env.cgKey,
      jupKey: env.jupKey,
      rpcUrl: env.rpcUrl,
      mode: "live",
      fetch: client.fetch,
    });
    const result = score(snapshot, SIZE_USD);
    const top = snapshot.pools[0] ?? null;
    const entry: CohortEntry = {
      mint: c.mint,
      cohortAt,
      sizeUsd: SIZE_USD,
      entryPriceUsd: top?.priceUsd ?? null,
      topPool: top?.address ?? null,
      stratum,
      snapshot,
      result,
    };
    writeFileSync(resolve(outDir, `${c.mint}.json`), JSON.stringify(entry, null, 2));
    verdicts[result.verdict] = (verdicts[result.verdict] ?? 0) + 1;
    strataCounts[stratum] = (strataCounts[stratum] ?? 0) + 1;
    written++;
    console.log(`${written}/${chosen.length} ${c.symbol} ${stratum} ${result.verdict}`);
  } catch (e) {
    console.error(`skip ${c.mint}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

writeFileSync(
  resolve(outDir, "_meta.json"),
  JSON.stringify({ cohortAt, sizeUsd: SIZE_USD, entries: written, verdicts, strata: strataCounts, coingeckoCalls: client.cgCalls(), discoveryCalls }, null, 2),
);
console.log(JSON.stringify({ dir: dirName, entries: written, verdicts, strata: strataCounts, coingeckoCalls: client.cgCalls(), discoveryCalls }));
