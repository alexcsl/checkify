import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALERT_BUDGET, ALERT_COOLDOWN_MS, ALERT_CRON, MAX_WATCHES_PER_RUN, WATCH_CALLS_BEST, WATCH_CALLS_WORST,
  decideAlert, formatAlert, runAlerts,
} from "../src/alerts.ts";
import { COHORT_CRON } from "../src/cohort.ts";
import type { Env } from "../src/env.ts";
import type { WatchRow } from "../src/repo.ts";
import { runScheduled } from "../src/scheduled.ts";
import { memoryRepo, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const env = { ...testEnv, TELEGRAM_BOT_TOKEN: "123:tok", JUPITER_API_KEY: "jup" } as Env;
const mintN = (i: number) => `Mint${String(i).padStart(3, "0")}${"1".repeat(33)}`;

const watch = (over: Partial<WatchRow> = {}): WatchRow => ({
  chatId: "42", mint: mintN(1), sizeUsd: 500, symbol: "TKN", baselineLossPct: 2, baselineVerdict: "holds", lastLossPct: 2,
  createdAt: NOW - 24 * HOUR, lastCheckedAt: NOW - HOUR, lastAlertedAt: null, ...over,
});
const ok = (lossPct: number) => ({ status: "ok" as const, inUsd: 500, outUsd: 500 * (1 - lossPct / 100), lossPct, quotedAt: "" });

interface FakeOpts {
  loss?: Record<string, number | "no_route">;
  liteStatus?: number;
  proStatus?: number;
  tgStatus?: number;
}

function fakeFetch(opts: FakeOpts = {}) {
  const calls: { url: string; body?: any }[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.startsWith("https://api.telegram.org/")) {
      const status = opts.tgStatus ?? 200;
      return new Response(JSON.stringify(status === 200 ? { ok: true } : { ok: false, description: "nope" }), { status });
    }
    const pro = url.startsWith("https://api.jup.ag/");
    const status = pro ? opts.proStatus ?? 200 : opts.liteStatus ?? 200;
    if (status !== 200) return new Response("{}", { status });
    const q = new URL(url).searchParams;
    const input_ = q.get("inputMint")!;
    const amount = Number(q.get("amount"));
    const token = input_ === USDC ? q.get("outputMint")! : input_;
    const loss = opts.loss?.[token] ?? 1;
    if (loss === "no_route") return new Response(JSON.stringify({ error: "COULD_NOT_FIND_ANY_ROUTE" }), { status: 400 });
    const out = input_ === USDC ? amount : Math.round(amount * (1 - loss / 100));
    return new Response(JSON.stringify({ outAmount: String(out), routePlan: [] }));
  };
  return { f, calls };
}

const tgCalls = <T extends { url: string }>(calls: T[]) => calls.filter((c) => c.url.startsWith("https://api.telegram.org/"));
const jupCalls = <T extends { url: string }>(calls: T[]) => calls.filter((c) => c.url.includes("jup.ag"));

describe("decideAlert", () => {
  it("alerts when the loss rises 5 points or more over the baseline", () => {
    expect(decideAlert(watch(), ok(6.9), NOW).alert).toBeNull();
    const d = decideAlert(watch(), ok(7), NOW);
    expect(d.alert).toBe("rise");
    expect(d.update).toEqual({ lastCheckedAt: NOW, lastLossPct: 7, baselineLossPct: 7, lastAlertedAt: NOW });
  });

  it("alerts when the loss crosses 15 percent even on a smaller rise", () => {
    expect(decideAlert(watch({ baselineLossPct: 13 }), ok(15.2), NOW).alert).toBe("cross");
    expect(decideAlert(watch({ baselineLossPct: 15.5 }), ok(17), NOW).alert).toBeNull();
    expect(decideAlert(watch({ baselineLossPct: 13 }), ok(14.9), NOW).alert).toBeNull();
  });

  it("alerts when the sell route disappears, once", () => {
    const d = decideAlert(watch(), { status: "no_route" }, NOW);
    expect(d.alert).toBe("no_route");
    expect(d.update).toMatchObject({ baselineLossPct: null, lastLossPct: null, lastAlertedAt: NOW });
    expect(decideAlert(watch({ baselineLossPct: null }), { status: "no_route" }, NOW + 7 * HOUR).alert).toBeNull();
  });

  it("sets a missing baseline silently when a route comes back", () => {
    const d = decideAlert(watch({ baselineLossPct: null }), ok(40), NOW);
    expect(d.alert).toBeNull();
    expect(d.update.baselineLossPct).toBe(40);
  });

  it("does not alert on a quote error and only moves the checked time", () => {
    const w = watch();
    const d = decideAlert(w, { status: "error" }, NOW);
    expect(d).toEqual({ alert: null, update: { lastCheckedAt: NOW, lastLossPct: 2, baselineLossPct: 2, lastAlertedAt: null } });
  });

  it("holds alerts for 6 hours after the last one and keeps the baseline meanwhile", () => {
    const recent = watch({ lastAlertedAt: NOW - ALERT_COOLDOWN_MS + 1 });
    const d = decideAlert(recent, ok(30), NOW);
    expect(d.alert).toBeNull();
    expect(d.update).toMatchObject({ baselineLossPct: 2, lastLossPct: 30 });
    expect(decideAlert(watch({ lastAlertedAt: NOW - ALERT_COOLDOWN_MS }), ok(30), NOW).alert).toBe("cross");
  });
});

describe("formatAlert", () => {
  it("shows old and new, escapes the symbol and has re-check and unwatch buttons", () => {
    const m = formatAlert(watch({ symbol: "<x>" }), ok(9));
    expect(m.text).toContain("Exit cost alert: &lt;x&gt;");
    expect(m.text).toContain("Now: put in $500, get back $455 (-9.0%) (7.0 points worse).");
    expect(m.text).toContain("Before: -2.0% exit loss.");
    expect(m.buttons).toEqual([[
      { text: "Re-check", url: `https://checkify-web.checkify-worker.workers.dev/#/?mint=${mintN(1)}&size=500` },
      { text: "Unwatch", callback_data: `u:${mintN(1)}` },
    ]]);
    expect(formatAlert(watch(), { status: "no_route" }).text).toContain("Jupiter finds no route to sell $500");
  });
});

describe("runAlerts", () => {
  it("alerts on a rise, moves the baseline and does not repeat on the next run", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f, calls } = fakeFetch({ loss: { [mintN(1)]: 9 } });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run).toMatchObject({ watches: 1, quoted: 1, alerts: 1 });
    expect(jupCalls(calls)).toHaveLength(2);
    expect(jupCalls(calls).every((c) => c.url.startsWith("https://lite-api.jup.ag/swap/v1/quote?"))).toBe(true);
    const tg = tgCalls(calls);
    expect(tg).toHaveLength(1);
    expect(tg[0]!.url).toMatch(/\/sendMessage$/);
    expect(tg[0]!.body).toMatchObject({ chat_id: "42", parse_mode: "HTML" });
    expect(repo.watches[0]).toMatchObject({ baselineLossPct: 9, lastLossPct: 9, lastAlertedAt: NOW, lastCheckedAt: NOW });

    const again = fakeFetch({ loss: { [mintN(1)]: 9.5 } });
    await runAlerts({ env, repo, fetch: again.f, now: () => NOW + 15 * 60_000 });
    expect(tgCalls(again.calls)).toHaveLength(0);
  });

  it("alerts when no sell route exists", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f, calls } = fakeFetch({ loss: { [mintN(1)]: "no_route" } });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run.alerts).toBe(1);
    expect(jupCalls(calls)).toHaveLength(1);
    expect(tgCalls(calls)[0]!.body.text).toContain("no route");
    expect(repo.watches[0]).toMatchObject({ baselineLossPct: null, lastAlertedAt: NOW });
  });

  it("keeps the baseline when Telegram fails so the alert is retried", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f } = fakeFetch({ loss: { [mintN(1)]: 9 }, tgStatus: 400 });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run.alerts).toBe(0);
    expect(repo.watches[0]).toMatchObject({ baselineLossPct: 2, lastAlertedAt: null, lastLossPct: 9, lastCheckedAt: NOW });
  });

  it("removes the watch when the user blocked the bot", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f } = fakeFetch({ loss: { [mintN(1)]: 9 }, tgStatus: 403 });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run.removed).toBe(1);
    expect(repo.watches).toHaveLength(0);
  });

  it("quotes a token watched by several chats once", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch({ chatId: "1" }), watch({ chatId: "2" }));
    const { f, calls } = fakeFetch({ loss: { [mintN(1)]: 9 } });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run).toMatchObject({ watches: 2, quoted: 1, alerts: 2 });
    expect(jupCalls(calls)).toHaveLength(2);
  });

  it("re-quotes the oldest-checked watches first", async () => {
    const repo = memoryRepo();
    for (let i = 0; i < MAX_WATCHES_PER_RUN + 5; i++) repo.watches.push(watch({ mint: mintN(i), lastCheckedAt: NOW - (i + 1) * HOUR }));
    const { f } = fakeFetch();
    await runAlerts({ env, repo, fetch: f, now: () => NOW });
    const untouched = repo.watches.filter((w) => w.lastCheckedAt !== NOW).map((w) => w.mint);
    expect(untouched).toEqual([0, 1, 2, 3, 4].map(mintN));
  });

  it("does nothing without a bot token", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f, calls } = fakeFetch({ loss: { [mintN(1)]: 50 } });
    const run = await runAlerts({ env: { ...env, TELEGRAM_BOT_TOKEN: undefined }, repo, fetch: f, now: () => NOW });
    expect(run.subrequests).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("alert subrequest budget", () => {
  it("has the stated per-run math", () => {
    expect(ALERT_BUDGET).toBe(40);
    expect(WATCH_CALLS_BEST).toBe(3);
    expect(WATCH_CALLS_WORST).toBe(6);
    expect(MAX_WATCHES_PER_RUN).toBe(12);
  });

  it("stays within budget in the common case: 12 watches, 37 subrequests", async () => {
    const repo = memoryRepo();
    for (let i = 0; i < 30; i++) repo.watches.push(watch({ mint: mintN(i) }));
    const { f, calls } = fakeFetch();
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run.watches).toBe(12);
    expect(calls).toHaveLength(24);
    expect(run.subrequests).toBe(1 + 12 * 3);
    expect(run.subrequests).toBeLessThanOrEqual(ALERT_BUDGET);
  });

  it("stays within budget in the worst case: pro fallback on every quote and an alert per watch", async () => {
    const repo = memoryRepo();
    const loss: Record<string, number> = {};
    for (let i = 0; i < 30; i++) {
      repo.watches.push(watch({ mint: mintN(i) }));
      loss[mintN(i)] = 30;
    }
    const { f, calls } = fakeFetch({ loss, liteStatus: 503 });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run.watches).toBe(6);
    expect(run.alerts).toBe(6);
    expect(jupCalls(calls)).toHaveLength(24);
    expect(tgCalls(calls)).toHaveLength(6);
    expect(run.subrequests).toBe(calls.length + 1 + 6);
    expect(run.subrequests).toBeLessThanOrEqual(ALERT_BUDGET);
  });

  it("skips a run that cannot quote without alerting", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f, calls } = fakeFetch({ liteStatus: 503, proStatus: 503 });
    const run = await runAlerts({ env, repo, fetch: f, now: () => NOW });
    expect(run.alerts).toBe(0);
    expect(jupCalls(calls)).toHaveLength(2);
    expect(tgCalls(calls)).toHaveLength(0);
    expect(repo.watches[0]).toMatchObject({ lastCheckedAt: NOW, baselineLossPct: 2 });
  });
});

describe("cron dispatch", () => {
  it("runs alerts on the alert cron and nothing else", async () => {
    const repo = memoryRepo();
    repo.watches.push(watch());
    const { f, calls } = fakeFetch({ loss: { [mintN(1)]: 9 } });
    let snapshots = 0;
    await runScheduled(env, ALERT_CRON, {
      repo, fetch: f, now: () => NOW,
      fetchSnapshot: async () => {
        snapshots++;
        throw new Error("no CoinGecko in alerts");
      },
    });
    expect(tgCalls(calls)).toHaveLength(1);
    expect(calls.some((c) => c.url.includes("coingecko"))).toBe(false);
    expect(snapshots).toBe(0);
  });

  it("is a distinct trigger in wrangler.jsonc within the 5-cron account limit", () => {
    const raw = readFileSync(join(import.meta.dirname, "..", "wrangler.jsonc"), "utf8");
    const crons = JSON.parse(raw).triggers.crons as string[];
    expect(crons).toContain(ALERT_CRON);
    expect(crons).toContain(COHORT_CRON);
    expect(new Set(crons).size).toBe(crons.length);
    expect(crons.length).toBeLessThanOrEqual(5);
  });
});
