import { fetchSnapshot } from "@checkify/data";
import { ALERT_CRON, runAlerts } from "./alerts.ts";
import { COHORT_CRON, runCohort } from "./cohort.ts";
import type { CheckContext } from "./check.ts";
import type { Env } from "./env.ts";
import { runLabelling } from "./label.ts";
import { runTracking } from "./track.ts";
import { d1Repo } from "./repo.ts";
import type { Repo } from "./repo.ts";

export interface ScheduledDeps {
  repo?: Repo;
  fetch?: typeof fetch;
  fetchSnapshot?: CheckContext["fetchSnapshot"];
  now?: () => number;
}

export async function runScheduled(env: Env, cron: string, deps: ScheduledDeps = {}): Promise<void> {
  const repo = deps.repo ?? d1Repo(env.DB);
  const now = deps.now ?? Date.now;
  const f = deps.fetch ?? fetch;
  if (cron === ALERT_CRON) {
    const alerts = await runAlerts({ env, repo, fetch: f, now });
    await runTracking({ env, repo, fetch: f, now }, alerts.subrequests, alerts.recorded);
    return;
  }
  if (cron === COHORT_CRON) {
    await runCohort({ env, repo, fetchSnapshot: deps.fetchSnapshot ?? fetchSnapshot, fetch: f, now });
    return;
  }
  const nowMs = now();
  await repo.purgeExpired(nowMs, Math.floor(nowMs / 60_000) - 60);
  await runLabelling({ env, repo, fetch: f, now });
}
