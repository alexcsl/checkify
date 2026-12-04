import { EXIT_QUOTE_CALLS_WORST, quoteExit } from "@checkify/data";
import type { Env } from "./env.ts";
import type { ExitQuoteRow, Repo } from "./repo.ts";

export const TRACK_TOTAL_BUDGET = 45;
export const TRACK_CALLS_PER_MINT = EXIT_QUOTE_CALLS_WORST;
export const TRACK_WINDOW_MS = 24 * 3_600_000;
export const TRACK_SLOT_MS = 15 * 60_000;

export interface TrackContext {
  env: Pick<Env, "JUPITER_API_KEY">;
  repo: Repo;
  fetch: typeof fetch;
  now: () => number;
}

export interface TrackRun {
  candidates: number;
  quoted: number;
  recorded: number;
  subrequests: number;
}

/** Re-quotes the exit for a rotating slice of recent board tokens so each one builds an exit cost history. */
export async function runTracking(ctx: TrackContext, usedSubrequests = 0, carried: ExitQuoteRow[] = []): Promise<TrackRun> {
  const run: TrackRun = { candidates: 0, quoted: 0, recorded: 0, subrequests: usedSubrequests };
  const upstream = ctx.fetch;
  const counting: typeof fetch = (input, init) => {
    run.subrequests++;
    return upstream(input, init);
  };
  const rows: ExitQuoteRow[] = [...carried];
  const flush = async () => {
    if (rows.length === 0) return;
    await ctx.repo.insertExitQuotes(rows);
    run.subrequests++;
    run.recorded = rows.length;
  };
  const nowMs = ctx.now();
  const mints = await ctx.repo.trackableMints(new Date(nowMs - TRACK_WINDOW_MS).toISOString());
  run.subrequests++;
  run.candidates = mints.length;
  if (mints.length === 0) {
    await flush();
    return run;
  }

  const perRun = Math.min(mints.length, Math.floor((TRACK_TOTAL_BUDGET - 1 - run.subrequests) / EXIT_QUOTE_CALLS_WORST));
  if (perRun <= 0) {
    await flush();
    return run;
  }
  const start = (Math.floor(nowMs / TRACK_SLOT_MS) * perRun) % mints.length;
  for (let i = 0; i < perRun; i++) {
    if (run.subrequests + EXIT_QUOTE_CALLS_WORST + 1 > TRACK_TOTAL_BUDGET) break;
    const m = mints[(start + i) % mints.length]!;
    const q = await quoteExit(m.mint, m.sizeUsd, { jupKey: ctx.env.JUPITER_API_KEY || undefined, fetch: counting });
    run.quoted++;
    if (q.status !== "ok") continue;
    rows.push({ mint: m.mint, sizeUsd: m.sizeUsd, lossPct: q.lossPct, outUsd: q.outUsd, createdAt: q.quotedAt });
  }
  await flush();
  return run;
}
