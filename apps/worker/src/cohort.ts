import { parseCandidates } from "@checkify/bench/candidates";
import type { Candidate } from "@checkify/bench/candidates";
import { dailyCapReached, logCheck } from "./check.ts";
import type { CheckContext } from "./check.ts";

export const COHORT_CRON = "*/30 * * * *";
export const COHORT_SIZE_USD = 500;
export const COHORT_MIN_RESERVE_USD = 3_000;
export const COHORT_EXCLUDE_DAYS = 7;
export const SUBREQUEST_LIMIT = 50;
export const SUBREQUEST_BUDGET = 40;
export const CANDIDATE_CALLS = 2;
export const RUN_OVERHEAD_CALLS = CANDIDATE_CALLS + 2;
export const CHECK_CALLS = 18;
export const CHECK_CALLS_WORST = 30;
export const MAX_TOKENS_PER_RUN = 3;

const CG_ONCHAIN = "https://pro-api.coingecko.com/api/v3/onchain";
const CG_NET = `${CG_ONCHAIN}/networks/solana`;
const DAY_MS = 86_400_000;
export const COHORT_SLOT_MS = 30 * 60_000;
export const ESTABLISHED_MIN_RESERVE_USD = 50_000;
export const ESTABLISHED_MIN_AGE_HOURS = 24;
export const LIQUID_MIN_RESERVE_USD = 250_000;
export const LIQUID_MIN_AGE_HOURS = 168;
export const LIQUID_PAGES = 6;
const FEEDS = 4;
export const ESTABLISHED_CACHE_KEY = "cohort:established:v2";
export const ESTABLISHED_CACHE_MS = FEEDS * COHORT_SLOT_MS;

const cycleOf = (nowMs: number): number => Math.floor(nowMs / (FEEDS * COHORT_SLOT_MS));

export function secondaryFeed(nowMs: number): { url: string; source: string } {
  const slot = ((Math.floor(nowMs / COHORT_SLOT_MS) % FEEDS) + FEEDS) % FEEDS;
  if (slot === 0) return { url: `${CG_NET}/new_pools?page=1`, source: "new_pools" };
  if (slot === 1) {
    return {
      url: `${CG_ONCHAIN}/pools/megafilter?networks=solana&sort=h24_volume_usd_desc&reserve_in_usd_min=5000&reserve_in_usd_max=100000&page=1`,
      source: "megafilter",
    };
  }
  if (slot === 2) return { url: `${CG_ONCHAIN}/search/pools?query=xStock&network=solana&page=1`, source: "rwa_xstocks" };
  const page = (((cycleOf(nowMs) % LIQUID_PAGES) + LIQUID_PAGES) % LIQUID_PAGES) + 1;
  return {
    url:
      `${CG_ONCHAIN}/pools/megafilter?networks=solana&sort=h24_tx_count_desc&reserve_in_usd_min=${LIQUID_MIN_RESERVE_USD}` +
      `&pool_created_hour_min=${LIQUID_MIN_AGE_HOURS}&page=${page}`,
    source: "established",
  };
}

export function batchSize(budget = SUBREQUEST_BUDGET): number {
  return Math.max(0, Math.min(MAX_TOKENS_PER_RUN, Math.floor((budget - RUN_OVERHEAD_CALLS) / CHECK_CALLS)));
}

export interface CohortContext extends Omit<CheckContext, "fetch"> {
  fetch: typeof fetch;
}

export interface CohortRun {
  candidates: number;
  picked: number;
  sampled: number;
  skipped: number;
  subrequests: number;
  capReached: boolean;
}

export function selectCandidates(lists: Candidate[][], taken: Set<string>, limit: number): Candidate[] {
  const queues = lists.map((l) => l.filter((c) => c.reserveUsd >= COHORT_MIN_RESERVE_USD));
  const out: Candidate[] = [];
  const seen = new Set(taken);
  while (out.length < limit && queues.some((q) => q.length)) {
    for (const q of queues) {
      const c = q.shift();
      if (!c || seen.has(c.mint)) continue;
      seen.add(c.mint);
      out.push(c);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export async function runCohort(ctx: CohortContext): Promise<CohortRun> {
  const run: CohortRun = { candidates: 0, picked: 0, sampled: 0, skipped: 0, subrequests: 0, capReached: false };
  const upstream = ctx.fetch;
  const counting: typeof fetch = (input, init) => {
    run.subrequests++;
    return upstream(input, init);
  };
  const nowMs = ctx.now();
  const size = batchSize();
  if (size === 0) return run;

  const taken = new Set(await ctx.repo.listCohortMintsSince(new Date(nowMs - COHORT_EXCLUDE_DAYS * DAY_MS).toISOString()));
  run.subrequests++;

  const headers = { "x-cg-pro-api-key": ctx.env.COINGECKO_API_KEY, accept: "application/json" };
  const list = async (url: string, source: string): Promise<Candidate[]> => {
    try {
      const res = await counting(url, { headers });
      return res.ok ? parseCandidates(await res.json(), source, nowMs) : [];
    } catch {
      return [];
    }
  };
  const secondary = secondaryFeed(nowMs);
  const [trending, second] = await Promise.all([
    list(`${CG_NET}/trending_pools?page=1&duration=24h`, "trending_pools"),
    list(secondary.url, secondary.source),
  ]);
  run.candidates = trending.length + second.length;
  const isEstablished = (c: Candidate) => c.reserveUsd >= ESTABLISHED_MIN_RESERVE_USD && c.ageHours >= ESTABLISHED_MIN_AGE_HOURS;
  let lead: Candidate[];
  run.subrequests++;
  if (secondary.source === "established") {
    const established = second.filter(isEstablished);
    lead = selectCandidates([[...established, ...trending.filter(isEstablished)]], taken, size);
    if (established.length) {
      await ctx.repo.putCachedResponse(ESTABLISHED_CACHE_KEY, JSON.stringify(established), nowMs + ESTABLISHED_CACHE_MS);
    }
  } else {
    let cached: Candidate[] = [];
    try {
      const hit = await ctx.repo.getCachedResponse(ESTABLISHED_CACHE_KEY, nowMs);
      cached = hit ? (JSON.parse(hit) as Candidate[]).filter(isEstablished) : [];
    } catch {}
    lead = selectCandidates([[...cached, ...trending.filter(isEstablished)]], taken, Math.min(size, 1));
  }
  const risky = cycleOf(nowMs) % 2 === 0 ? [trending, second] : [second, trending];
  const picked = [
    ...lead,
    ...selectCandidates(risky, new Set([...taken, ...lead.map((c) => c.mint)]), size - lead.length),
  ];
  run.picked = picked.length;

  for (const c of picked) {
    if (run.subrequests + CHECK_CALLS_WORST > SUBREQUEST_LIMIT) break;
    run.subrequests++;
    if (await dailyCapReached(ctx.repo, ctx.now())) {
      run.capReached = true;
      break;
    }
    run.subrequests++;
    const outcome = await logCheck({ ...ctx, fetch: counting }, c.mint, COHORT_SIZE_USD, "cohort", false);
    if (outcome.status === "ok") run.sampled++;
    else run.skipped++;
  }
  return run;
}
