import { createApp } from "./app.ts";
import type { Env } from "./env.ts";
import { runLabelling } from "./label.ts";
import { d1Repo } from "./repo.ts";

const app = createApp();

async function runScheduled(env: Env): Promise<void> {
  const repo = d1Repo(env.DB);
  const nowMs = Date.now();
  await repo.purgeExpired(nowMs, Math.floor(nowMs / 60_000) - 60);
  await runLabelling({ env, repo, fetch, now: Date.now });
}

export default {
  fetch: app.fetch,
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runScheduled(env));
  },
} satisfies ExportedHandler<Env>;
