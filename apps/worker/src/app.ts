import { fetchRoundTrips, fetchSnapshot } from "@checkify/data";
import { createMcpHandler } from "agents/mcp/server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { registerActions } from "./actions.ts";
import { loadBenchmark } from "./benchmark.ts";
import { performBoard, performStats } from "./board.ts";
import { edgeCache } from "./edgeCache.ts";
import type { EdgeCacheStore } from "./edgeCache.ts";
import { performHistory } from "./history.ts";
import { MINT_PATTERN, parseSize, performCheck, performQuote } from "./check.ts";
import type { CheckContext } from "./check.ts";
import type { Env } from "./env.ts";
import { buildSwap, NOT_BUYABLE_MESSAGE } from "./swap.ts";
import { buildMcpServer } from "./mcp.ts";
import { performPortfolio } from "./portfolio.ts";
import { d1Repo } from "./repo.ts";
import { performResolve } from "./resolve.ts";
import type { Repo } from "./repo.ts";
import { handleUpdate, safeEqual } from "./telegram.ts";
import type { TgUpdate } from "./telegram.ts";
import { registerX402 } from "./x402.ts";

export const BENCHMARK_CACHE_KEY = "benchmark:v1";
export const BENCHMARK_CACHE_MS = 5 * 60_000;

export interface AppOptions {
  repo?: (env: Env) => Repo;
  fetchSnapshot?: CheckContext["fetchSnapshot"];
  fetchRoundTrips?: CheckContext["fetchRoundTrips"] | null;
  fetch?: typeof fetch;
  now?: () => number;
  edgeCacheStore?: () => EdgeCacheStore | null;
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<{ Bindings: Env }>();
  app.onError((err, c) => {
    console.error("request failed", err instanceof Error ? err.message : String(err));
    return c.json({ error: "internal" }, 500, { "access-control-allow-origin": "*" });
  });
  const now = options.now ?? Date.now;
  const repoFor = options.repo ?? ((env: Env) => d1Repo(env.DB));
  const ctxFor = (env: Env): CheckContext => ({
    env,
    repo: repoFor(env),
    fetchSnapshot: options.fetchSnapshot ?? fetchSnapshot,
    fetchRoundTrips: options.fetchRoundTrips === null ? undefined : (options.fetchRoundTrips ?? (options.fetchSnapshot ? undefined : fetchRoundTrips)),
    fetch: options.fetch,
    now,
  });
  const ipOf = (req: Request) => req.headers.get("cf-connecting-ip") ?? "local";
  const publicCors = cors({ origin: "*", allowMethods: ["GET", "OPTIONS"] });

  app.use("/health", publicCors);
  app.use("/check", publicCors);
  app.use("/quote", publicCors);
  app.use("/benchmark", publicCors);
  app.use("/portfolio", publicCors);
  app.use("/board", publicCors);
  app.use("/history", publicCors);
  app.use("/stats", publicCors);
  app.use("/resolve", publicCors);
  app.use("/swap/build", cors({ origin: "*", allowMethods: ["POST", "OPTIONS"], allowHeaders: ["content-type"] }));

  const cache = (sec: number) => edgeCache(sec, options.edgeCacheStore);
  app.use("/benchmark", cache(300));
  app.use("/board", cache(60));
  app.use("/stats", cache(60));
  app.use("/history", cache(120));
  app.use("/quote", cache(60));

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/check", async (c) => {
    const mint = c.req.query("mint") ?? "";
    if (!MINT_PATTERN.test(mint)) return c.json({ error: "invalid_mint" }, 400);
    const size = parseSize(c.req.query("size"));
    if (size === null) return c.json({ error: "invalid_size" }, 400);

    const outcome = await performCheck(ctxFor(c.env), mint, size, ipOf(c.req.raw));
    switch (outcome.status) {
      case "ok":
        c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
        return c.json(outcome.body);
      case "not_found":
        return c.json({ error: "not_found" }, 404);
      case "rate_limited":
        c.header("retry-after", String(outcome.retryAfterSec));
        return c.json({ error: "rate_limited" }, 429);
      default:
        if (outcome.code === "base_asset") return c.json({ error: "base_asset", message: outcome.message }, 422);
        return c.json({ error: "upstream_error" }, 502);
    }
  });

  app.get("/quote", async (c) => {
    const mint = c.req.query("mint") ?? "";
    if (!MINT_PATTERN.test(mint)) return c.json({ error: "invalid_mint" }, 400);
    const size = parseSize(c.req.query("size"));
    if (size === null) return c.json({ error: "invalid_size" }, 400);
    const outcome = await performQuote(ctxFor(c.env), mint, size, ipOf(c.req.raw));
    switch (outcome.status) {
      case "ok":
        c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
        return c.json(outcome.body);
      case "rate_limited":
        c.header("retry-after", String(outcome.retryAfterSec));
        return c.json({ error: "rate_limited" }, 429);
      default:
        if (outcome.code === "base_asset") return c.json({ error: "base_asset", message: outcome.message }, 422);
        return c.json({ error: "upstream_error" }, 502);
    }
  });

  app.get("/resolve", async (c) => {
    const outcome = await performResolve({ env: c.env, repo: repoFor(c.env), now, fetch: options.fetch }, c.req.query("q") ?? "", ipOf(c.req.raw));
    switch (outcome.status) {
      case "ok":
        c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
        return c.json(outcome.body);
      case "invalid":
        return c.json({ error: "invalid_query" }, 400);
      case "not_found":
        return c.json({ error: "not_found" }, 404);
      case "rate_limited":
        c.header("retry-after", String(outcome.retryAfterSec));
        return c.json({ error: "rate_limited" }, 429);
      default:
        return c.json({ error: "upstream_error" }, 502);
    }
  });

  app.get("/portfolio", async (c) => {
    const owner = c.req.query("owner") ?? "";
    const outcome = await performPortfolio({ env: c.env, repo: repoFor(c.env), now, fetch: options.fetch }, owner, ipOf(c.req.raw));
    switch (outcome.status) {
      case "ok":
        c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
        return c.json(outcome.body);
      case "invalid":
        return c.json({ error: "invalid_owner" }, 400);
      case "rate_limited":
        c.header("retry-after", String(outcome.retryAfterSec));
        return c.json({ error: "rate_limited" }, 429);
      default:
        return c.json({ error: "upstream_error" }, 502);
    }
  });

  app.post("/swap/build", async (c) => {
    let body: unknown = null;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_body" }, 400);
    }
    const outcome = await buildSwap(
      { env: c.env, repo: repoFor(c.env), now, fetch: options.fetch, check: ctxFor(c.env) },
      body,
      ipOf(c.req.raw),
    );
    switch (outcome.status) {
      case "ok":
        return c.json(outcome.body);
      case "invalid":
        return c.json({ error: outcome.error }, 400);
      case "not_buyable":
        return c.json({ error: "not_buyable", message: NOT_BUYABLE_MESSAGE }, 403);
      case "rate_limited":
        c.header("retry-after", String(outcome.retryAfterSec));
        return c.json({ error: "rate_limited" }, 429);
      case "no_route":
        return c.json({ error: "no_route" }, 422);
      default:
        return c.json({ error: outcome.busy ? "upstream_busy" : "upstream_error" }, outcome.busy ? 503 : 502);
    }
  });

  app.get("/benchmark", async (c) => {
    const repo = repoFor(c.env);
    const nowMs = now();
    c.header("cache-control", "public, max-age=300");
    const hit = await repo.getCachedResponse(BENCHMARK_CACHE_KEY, nowMs);
    if (hit) {
      c.header("x-checkify-cache", "hit");
      return c.body(hit, 200, { "content-type": "application/json" });
    }
    const body = JSON.stringify(await loadBenchmark(repo, nowMs));
    await repo.putCachedResponse(BENCHMARK_CACHE_KEY, body, nowMs + BENCHMARK_CACHE_MS);
    c.header("x-checkify-cache", "miss");
    return c.body(body, 200, { "content-type": "application/json" });
  });

  app.get("/board", async (c) => {
    const outcome = await performBoard(repoFor(c.env), now(), c.req.query("filter"), c.req.query("limit"));
    if (outcome.status === "invalid") return c.json({ error: outcome.error }, 400);
    c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
    c.header("cache-control", "public, max-age=60");
    return c.json(outcome.body);
  });

  app.get("/history", async (c) => {
    const outcome = await performHistory(repoFor(c.env), now(), c.req.query("mint"));
    if (outcome.status === "invalid") return c.json({ error: outcome.error }, 400);
    c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
    c.header("cache-control", "public, max-age=120");
    return c.json(outcome.body);
  });

  app.get("/stats", async (c) => {
    const outcome = await performStats(repoFor(c.env), now());
    c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
    c.header("cache-control", "public, max-age=60");
    return c.json(outcome.body);
  });

  app.post("/telegram/webhook", async (c) => {
    const secret = c.env.TELEGRAM_WEBHOOK_SECRET;
    const given = c.req.header("x-telegram-bot-api-secret-token") ?? "";
    if (!secret || !(await safeEqual(given, secret))) return c.json({ error: "unauthorized" }, 401);
    let update: TgUpdate;
    try {
      update = (await c.req.json()) as TgUpdate;
    } catch {
      return c.json({ ok: true });
    }
    const result = await handleUpdate(
      { check: ctxFor(c.env), fetch: options.fetch ?? fetch, token: c.env.TELEGRAM_BOT_TOKEN },
      update ?? {},
    );
    if (result.work) {
      try {
        c.executionCtx.waitUntil(result.work);
      } catch {
        await result.work;
      }
    }
    return c.json(result.reply ?? { ok: true });
  });

  registerX402(app, { ctxFor, fetch: options.fetch });
  registerActions(app, { ctxFor, repoFor, now, fetch: options.fetch });

  app.all("/mcp", (c) => {
    const handler = createMcpHandler(() => buildMcpServer(ctxFor(c.env), ipOf(c.req.raw)));
    return handler.fetch(c.req.raw);
  });

  return app;
}
