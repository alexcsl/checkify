import { EXIT_QUOTE_CALLS_WORST, quoteExit } from "@checkify/data";
import type { ExitQuote } from "@checkify/data";
import type { Env } from "./env.ts";
import type { ExitQuoteRow, Repo, WatchRow, WatchUpdate } from "./repo.ts";
import { checkUrl, lossText, sendMessage, tokenLabel, unwatchButton, usd, verdictWord } from "./telegram.ts";
import type { OutMessage } from "./telegram.ts";

export const ALERT_CRON = "*/15 * * * *";
export const ALERT_RISE_POINTS = 5;
export const ALERT_LOSS_PCT = 15;
export const ALERT_COOLDOWN_MS = 6 * 3_600_000;
export const ALERT_BUDGET = 40;
export const ALERT_OVERHEAD_CALLS = 1;
export const WATCH_CALLS_BEST = 2 + 1;
export const WATCH_CALLS_WORST = EXIT_QUOTE_CALLS_WORST + 1 + 1;
export const MAX_WATCHES_PER_RUN = Math.floor(
  (ALERT_BUDGET - ALERT_OVERHEAD_CALLS - (WATCH_CALLS_WORST - WATCH_CALLS_BEST)) / WATCH_CALLS_BEST,
);

export type AlertKind = "rise" | "cross" | "no_route";

export interface AlertDecision {
  alert: AlertKind | null;
  update: WatchUpdate;
}

export interface AlertContext {
  env: Pick<Env, "JUPITER_API_KEY" | "TELEGRAM_BOT_TOKEN">;
  repo: Repo;
  fetch: typeof fetch;
  now: () => number;
}

export interface AlertRun {
  watches: number;
  quoted: number;
  alerts: number;
  removed: number;
  subrequests: number;
  recorded: ExitQuoteRow[];
}

export function decideAlert(w: WatchRow, q: ExitQuote, nowMs: number): AlertDecision {
  const keep: WatchUpdate = {
    lastCheckedAt: nowMs,
    lastLossPct: w.lastLossPct,
    baselineLossPct: w.baselineLossPct,
    lastAlertedAt: w.lastAlertedAt,
  };
  if (q.status === "error") return { alert: null, update: keep };
  const cooled = w.lastAlertedAt === null || nowMs - w.lastAlertedAt >= ALERT_COOLDOWN_MS;
  const base = w.baselineLossPct;

  if (q.status === "no_route") {
    const update = { ...keep, lastLossPct: null };
    if (base === null || !cooled) return { alert: null, update };
    return { alert: "no_route", update: { ...update, baselineLossPct: null, lastAlertedAt: nowMs } };
  }

  const update = { ...keep, lastLossPct: q.lossPct };
  if (base === null) return { alert: null, update: { ...update, baselineLossPct: q.lossPct } };
  const kind: AlertKind | null =
    base < ALERT_LOSS_PCT && q.lossPct >= ALERT_LOSS_PCT ? "cross" : q.lossPct - base >= ALERT_RISE_POINTS ? "rise" : null;
  if (!kind || !cooled) return { alert: null, update };
  return { alert: kind, update: { ...update, baselineLossPct: q.lossPct, lastAlertedAt: nowMs } };
}

export function formatAlert(w: WatchRow, q: ExitQuote): OutMessage {
  const label = tokenLabel(w.symbol, w.mint);
  const before = w.baselineLossPct === null ? "no route" : `${lossText(w.baselineLossPct)} exit loss`;
  const lines = [`<b>Exit cost alert: ${label}</b>`];
  if (q.status === "ok") {
    const delta = w.baselineLossPct === null ? "" : ` (${(q.lossPct - w.baselineLossPct).toFixed(1)} points worse)`;
    lines.push(`Now: put in ${usd(q.inUsd)}, get back ${usd(q.outUsd)} (${lossText(q.lossPct)})${delta}.`);
  } else {
    lines.push(`Now: Jupiter finds no route to sell ${usd(w.sizeUsd)} of ${label}.`);
  }
  lines.push(`Before: ${before}. Verdict when watched: ${verdictWord(w.baselineVerdict)}.`, "Quotes: Jupiter. Not financial advice.");
  const url = checkUrl(w.mint, w.sizeUsd);
  return {
    text: lines.join("\n"),
    buttons: [[{ text: "Re-check", url }, unwatchButton(w.mint)]],
  };
}

export async function runAlerts(ctx: AlertContext): Promise<AlertRun> {
  const run: AlertRun = { watches: 0, quoted: 0, alerts: 0, removed: 0, subrequests: 0, recorded: [] };
  const token = ctx.env.TELEGRAM_BOT_TOKEN;
  if (!token) return run;
  const upstream = ctx.fetch;
  const counting: typeof fetch = (input, init) => {
    run.subrequests++;
    return upstream(input, init);
  };
  const bot = { fetch: counting, token };

  const rows = await ctx.repo.oldestWatches(MAX_WATCHES_PER_RUN);
  run.subrequests += ALERT_OVERHEAD_CALLS;
  const quotes = new Map<string, ExitQuote>();

  for (const w of rows) {
    if (run.subrequests + WATCH_CALLS_WORST > ALERT_BUDGET) break;
    run.watches++;
    const key = `${w.mint}:${w.sizeUsd}`;
    let q = quotes.get(key);
    if (!q) {
      q = await quoteExit(w.mint, w.sizeUsd, { jupKey: ctx.env.JUPITER_API_KEY || undefined, fetch: counting });
      quotes.set(key, q);
      run.quoted++;
      if (q.status === "ok") {
        run.recorded.push({ mint: w.mint, sizeUsd: w.sizeUsd, lossPct: q.lossPct, outUsd: q.outUsd, createdAt: q.quotedAt });
      }
    }
    const nowMs = ctx.now();
    const decision = decideAlert(w, q, nowMs);
    let update = decision.update;
    if (decision.alert) {
      const sent = await sendMessage(bot, w.chatId, formatAlert(w, q));
      if (sent.status === 403) {
        await ctx.repo.deleteWatch(w.chatId, w.mint);
        run.subrequests++;
        run.removed++;
        continue;
      }
      if (sent.ok) run.alerts++;
      else update = { ...update, baselineLossPct: w.baselineLossPct, lastAlertedAt: w.lastAlertedAt };
    }
    await ctx.repo.updateWatch(w.chatId, w.mint, update);
    run.subrequests++;
  }
  return run;
}
