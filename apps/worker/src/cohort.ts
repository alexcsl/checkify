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
export const CHECK_CALLS = 17;
export const CHECK_CALLS_WORST = 29;
export const MAX_TOKENS_PER_RUN = 3;

const CG_NET = "https://pro-api.coingecko.com/api/v3/onchain/networks/solana";
const DAY_MS = 86_400_000;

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
  const list = async (path: string, source: string): Promise<Candidate[]> => {
    try {
      const res = await counting(`${CG_NET}${path}`, { headers });
      return res.ok ? parseCandidates(await res.json(), source, nowMs) : [];
    } catch {
      return [];
    }
  };
  const [trending, fresh] = await Promise.all([
    list("/trending_pools?page=1&duration=24h", "trending_pools"),
    list("/new_pools?page=1", "new_pools"),
  ]);
  run.candidates = trending.length + fresh.length;
  const picked = selectCandidates([trending, fresh], taken, size);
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
