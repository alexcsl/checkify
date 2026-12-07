import { defaultPolicy, safeExitSize } from "@checkify/core";
import type { RoundTrip, Status, Verdict } from "@checkify/core";
import { shortReason } from "./board.ts";
import { ATTRIBUTION, DEFAULT_SIZE_USD, MAX_SIZE_USD, MIN_SIZE_USD, MINT_PATTERN, parseSize, performCheck } from "./check.ts";
import type { CheckContext, CheckResponse } from "./check.ts";
import { dollarsBack } from "./money.ts";
import type { WatchRow } from "./repo.ts";
import { parseQuery, performResolve } from "./resolve.ts";

export const BOT_USERNAME = "Checkify_SOL_Bot";
export const WEB_URL = "https://usecheckify.vercel.app";
export const WATCHES_PER_CHAT = 10;
export const WATCHES_GLOBAL = 500;
export const MAX_REASONS = 3;
export const REASON_CHARS = 160;

const TG_API = "https://api.telegram.org";

export interface BotContext {
  check: CheckContext;
  fetch: typeof fetch;
  token: string | undefined;
}

export interface TgChat {
  id: number;
  type?: string;
}

export interface TgUpdate {
  update_id?: number;
  message?: { message_id?: number; chat?: TgChat; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat?: TgChat } };
}

export type InlineButton = { text: string; callback_data: string } | { text: string; url: string };

export interface OutMessage {
  text: string;
  buttons?: InlineButton[][];
}

export interface UpdateResult {
  reply?: Record<string, unknown>;
  work?: Promise<void>;
}

export interface TgSendResult {
  ok: boolean;
  status: number;
  description?: string;
}

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ax = new Uint8Array(x);
  const by = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < ax.length; i++) diff |= ax[i]! ^ by[i]!;
  return diff === 0;
}

export const checkUrl = (mint: string, sizeUsd: number): string =>
  `${WEB_URL}/#/?mint=${encodeURIComponent(mint)}&size=${encodeURIComponent(String(sizeUsd))}`;

export function usd(n: number): string {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

export const lossText = (lossPct: number): string => `${lossPct >= 0 ? "-" : "+"}${Math.abs(lossPct).toFixed(1)}%`;

export const NO_SELL_ROUTE = "No single sell route at this size right now.";

export function tripText(t: Pick<RoundTrip, "inUsd" | "outUsd" | "lossPct">, lead = "Put in"): string {
  if (t.outUsd === null || t.lossPct === null) return `${lead} ${usd(t.inUsd)}: ${NO_SELL_ROUTE}`;
  return `${lead} ${usd(t.inUsd)}, get back ${usd(dollarsBack(t.outUsd, t.inUsd))} (${lossText(t.lossPct)})`;
}

const VERDICT_WORD: Record<Verdict, string> = { holds: "HOLDS", caution: "CAUTION", fails: "FAILS", insufficient: "INSUFFICIENT DATA" };
export const verdictWord = (v: string): string => VERDICT_WORD[v as Verdict] ?? v.toUpperCase();

const SEVERITY: Record<Status, number> = { fail: 0, caution: 1, insufficient: 2, pass: 3 };

export function decidingReasons(r: CheckResponse, max = MAX_REASONS): string[] {
  return r.signals
    .filter((s) => !defaultPolicy.contextOnlySignals.includes(s.id))
    .filter((s) => r.verdict === "holds" || s.status !== "pass")
    .sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status])
    .slice(0, max)
    .map((s) => shortReason(s.reason, REASON_CHARS));
}

export const tokenLabel = (symbol: string | null | undefined, mint: string): string =>
  escapeHtml(symbol?.trim() || `${mint.slice(0, 4)}...${mint.slice(-4)}`);

export function formatCheck(r: CheckResponse): OutMessage {
  const symbol = tokenLabel(r.token?.symbol, r.mint);
  const name = r.token?.name?.trim();
  const lines = [`<b>${verdictWord(r.verdict)}</b>  ${symbol}${name && name !== r.token?.symbol ? ` (${escapeHtml(name)})` : ""}`];
  const one = r.roundTrips?.find((t) => t.multiplier === 1);
  const three = r.roundTrips?.find((t) => t.multiplier === 3);
  if (one) lines.push(tripText(one));
  else lines.push(`No Jupiter exit quote at ${usd(r.sizeUsd)}.`);
  if (three) lines.push(tripText(three, "At 3x: put in"));
  const safe = safeExitSize(r.roundTrips, defaultPolicy.exitLossPct1x.pass);
  if (safe) {
    const size = safe.kind === "below" ? `under ${usd(safe.usd)}` : safe.kind === "above" ? `over ${usd(safe.usd)}` : `about ${usd(Math.floor(safe.usd / 10) * 10)}`;
    lines.push(`Safe exit size: ${size} with ${safe.maxLossPct}% or less lost`);
  }
  const reasons = decidingReasons(r);
  if (reasons.length) lines.push("", ...reasons.map((x) => `- ${escapeHtml(x)}`));
  const url = checkUrl(r.mint, r.sizeUsd);
  lines.push(
    "",
    `Confidence: ${escapeHtml(r.confidence)}`,
    `<a href="${escapeHtml(url)}">Full check</a> | <a href="${ATTRIBUTION.url}">${ATTRIBUTION.text}</a>`,
  );
  return {
    text: lines.join("\n"),
    buttons: [[
      { text: "Watch exit cost", callback_data: `w:${r.mint}:${r.sizeUsd}` },
      { text: "Open full check", url },
    ]],
  };
}

export const HELP_TEXT = [
  "Checkify shows what it costs to get out of a Solana token: put in $500, see how many dollars come back. " +
    "It gives a market verdict (holds, caution, fails) and can alert you when the exit cost rises.",
  "",
  "/check &lt;token&gt; [size] - exit cost and verdict, size in USD (default 500)",
  "/watch &lt;mint&gt; [size] - alert me when the exit cost rises",
  "/unwatch &lt;mint&gt; - stop alerts for a token",
  "/list - your watches",
  "A token can be a mint address, a pump.fun, DexScreener or Birdeye link, or a ticker. You can also just paste a mint or link.",
  "",
  "Data: CoinGecko. Quotes: Jupiter. Not financial advice.",
].join("\n");

const SHORT_HELP = "Send a Solana mint address or token link, or /check &lt;token&gt;. /help lists the commands.";

export type Command =
  | { kind: "help" }
  | { kind: "check" | "watch"; mint: string; size: number }
  | { kind: "lookup"; query: string; size: number }
  | { kind: "unwatch"; mint: string }
  | { kind: "list" }
  | { kind: "usage"; text: string }
  | { kind: "unknown" }
  | { kind: "ignore" };

function mintAndSize(args: string[], usage: string): Command | { mint: string; size: number } {
  const [mint = "", rawSize] = args;
  if (!MINT_PATTERN.test(mint)) return { kind: "usage", text: usage };
  const size = parseSize(rawSize?.replace(/[$,]/g, ""));
  if (size === null) return { kind: "usage", text: `Size must be a number of USD from ${usd(MIN_SIZE_USD)} to ${usd(MAX_SIZE_USD)}.` };
  return { mint, size };
}

export function parseCommand(raw: string, botUsername = BOT_USERNAME): Command {
  const text = raw.trim();
  const parts = text.split(/\s+/).filter(Boolean);
  const head = parts[0] ?? "";
  if (!head.startsWith("/")) {
    if (MINT_PATTERN.test(head) && parts.length <= 2) {
      const r = mintAndSize(parts, SHORT_HELP);
      return "kind" in r ? r : { kind: "check", ...r };
    }
    if (parts.length <= 2 && /^(https?:\/\/|[a-z0-9-]+\.[a-z]{2,}\/)/i.test(head) && parseQuery(head).kind !== "invalid") {
      const size = parseSize(parts[1]?.replace(/[$,]/g, ""));
      if (size !== null) return { kind: "lookup", query: head, size };
    }
    return { kind: "unknown" };
  }
  const [cmd = "", target] = head.slice(1).split("@");
  if (target !== undefined && target.toLowerCase() !== botUsername.toLowerCase()) return { kind: "ignore" };
  const args = parts.slice(1);
  switch (cmd.toLowerCase()) {
    case "start":
    case "help":
      return { kind: "help" };
    case "check": {
      const usage = "Usage: /check &lt;mint, link or ticker&gt; [size in USD]";
      if (args[0] && !MINT_PATTERN.test(args[0])) {
        const last = args.at(-1)!.replace(/[$,]/g, "");
        const sized = args.length > 1 && /^\d+(\.\d+)?$/.test(last);
        const query = (sized ? args.slice(0, -1) : args).join(" ");
        const size = parseSize(sized ? last : undefined);
        if (size === null) return { kind: "usage", text: `Size must be a number of USD from ${usd(MIN_SIZE_USD)} to ${usd(MAX_SIZE_USD)}.` };
        return parseQuery(query).kind === "invalid" ? { kind: "usage", text: usage } : { kind: "lookup", query, size };
      }
      const r = mintAndSize(args, usage);
      return "kind" in r ? r : { kind: "check", ...r };
    }
    case "watch": {
      const r = mintAndSize(args, "Usage: /watch &lt;mint&gt; [size in USD]");
      return "kind" in r ? r : { kind: "watch", ...r };
    }
    case "unwatch":
      return MINT_PATTERN.test(args[0] ?? "") ? { kind: "unwatch", mint: args[0]! } : { kind: "usage", text: "Usage: /unwatch &lt;mint&gt;" };
    case "list":
      return { kind: "list" };
    default:
      return { kind: "unknown" };
  }
}

const markup = (buttons?: InlineButton[][]) => (buttons ? { reply_markup: { inline_keyboard: buttons } } : {});

export function messagePayload(chatId: number | string, m: OutMessage): Record<string, unknown> {
  return {
    chat_id: chatId,
    text: m.text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...markup(m.buttons),
  };
}

export async function tgCall(
  f: typeof fetch, token: string | undefined, method: string, payload: Record<string, unknown>,
): Promise<TgSendResult> {
  if (!token) return { ok: false, status: 0, description: "missing bot token" };
  try {
    const res = await f(`${TG_API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    let body: { ok?: boolean; description?: string } | null = null;
    try {
      body = (await res.json()) as { ok?: boolean; description?: string };
    } catch {}
    const ok = res.ok && body?.ok === true;
    if (!ok) console.warn(`telegram ${method} failed: ${res.status} ${body?.description ?? ""}`.trim());
    return { ok, status: res.status, description: body?.description };
  } catch {
    console.warn(`telegram ${method} failed: network error`);
    return { ok: false, status: 0, description: "network error" };
  }
}

export const sendMessage = (b: Pick<BotContext, "fetch" | "token">, chatId: number | string, m: OutMessage) =>
  tgCall(b.fetch, b.token, "sendMessage", messagePayload(chatId, m));

const respond = (chatId: number, m: OutMessage): Record<string, unknown> => ({ method: "sendMessage", ...messagePayload(chatId, m) });

const clientKey = (chatId: number | string) => `tg-${chatId}`;

async function runCheck(b: BotContext, chatId: number, mint: string, size: number) {
  const outcome = await performCheck(b.check, mint, size, clientKey(chatId));
  if (outcome.status === "ok") await b.check.repo.bumpCounter("telegram_checks");
  return outcome;
}

function failureMessage(status: "not_found" | "rate_limited" | "error", retryAfterSec = 0): OutMessage {
  if (status === "not_found") return { text: "No pools were found for this mint on Solana." };
  if (status === "rate_limited") return { text: `Too many checks from this chat. Try again in ${retryAfterSec} seconds.` };
  return { text: "The check could not be completed. Try again shortly." };
}

export async function doCheck(b: BotContext, chatId: number, mint: string, size: number): Promise<void> {
  const outcome = await runCheck(b, chatId, mint, size);
  if (outcome.status === "ok") await sendMessage(b, chatId, formatCheck(outcome.body));
  else await sendMessage(b, chatId, failureMessage(outcome.status, outcome.status === "rate_limited" ? outcome.retryAfterSec : 0));
}

export async function doLookup(b: BotContext, chatId: number, query: string, size: number): Promise<void> {
  const ctx = { env: b.check.env, repo: b.check.repo, now: b.check.now, fetch: b.check.fetch };
  const outcome = await performResolve(ctx, query, clientKey(chatId));
  if (outcome.status === "ok") {
    const body = outcome.body;
    if ("mint" in body) return doCheck(b, chatId, body.mint, size);
    const matches = body.matches.slice(0, 4);
    await sendMessage(b, chatId, {
      text: `Several Solana tokens match. Pick one to check at ${usd(size)}:`,
      buttons: matches.map((m) => [
        { text: `${m.symbol || m.name} (${m.mint.slice(0, 4)}...${m.mint.slice(-4)}), pool ${usd(m.reserveUsd)}`, callback_data: `c:${m.mint}:${size}` },
      ]),
    });
    return;
  }
  if (outcome.status === "not_found" || outcome.status === "invalid") {
    await sendMessage(b, chatId, { text: "No Solana token matched that. Paste the mint address or a pump.fun or DexScreener link." });
    return;
  }
  await sendMessage(b, chatId, failureMessage(outcome.status, outcome.status === "rate_limited" ? outcome.retryAfterSec : 0));
}

export const unwatchButton = (mint: string): InlineButton => ({ text: "Unwatch", callback_data: `u:${mint}` });

export async function doWatch(b: BotContext, chatId: number, mint: string, size: number): Promise<void> {
  const repo = b.check.repo;
  const chat = String(chatId);
  const existing = await repo.listWatches(chat);
  const isNew = !existing.some((w) => w.mint === mint);
  if (isNew && existing.length >= WATCHES_PER_CHAT) {
    await sendMessage(b, chatId, { text: `This chat already watches ${WATCHES_PER_CHAT} tokens. Use /unwatch &lt;mint&gt; to free a slot.` });
    return;
  }
  if (isNew && (await repo.countWatches()) >= WATCHES_GLOBAL) {
    await sendMessage(b, chatId, { text: "Checkify is watching as many tokens as it can right now. Try again later." });
    return;
  }
  const outcome = await runCheck(b, chatId, mint, size);
  if (outcome.status !== "ok") {
    await sendMessage(b, chatId, failureMessage(outcome.status, outcome.status === "rate_limited" ? outcome.retryAfterSec : 0));
    return;
  }
  const r = outcome.body;
  const one = r.roundTrips?.find((t) => t.multiplier === 1);
  const nowMs = b.check.now();
  const row: WatchRow = {
    chatId: chat,
    mint,
    sizeUsd: size,
    symbol: r.token?.symbol || null,
    baselineLossPct: one ? one.lossPct : null,
    baselineVerdict: r.verdict,
    lastLossPct: one ? one.lossPct : null,
    createdAt: nowMs,
    lastCheckedAt: nowMs,
    lastAlertedAt: null,
  };
  await repo.upsertWatch(row);
  const label = tokenLabel(row.symbol, mint);
  const baseline = one
    ? `Baseline: ${tripText(one, "put in").replace(/\.$/, "")}. Verdict ${verdictWord(r.verdict)}.`
    : `No Jupiter exit quote right now. Verdict ${verdictWord(r.verdict)}. The baseline is set once a route appears.`;
  await sendMessage(b, chatId, {
    text: [
      `Watching <b>${label}</b> at ${usd(size)}.`,
      baseline,
      "You get a message if the exit loss rises 5 points or more, crosses 15%, or the sell route disappears.",
    ].join("\n"),
    buttons: [[unwatchButton(mint), { text: "Open full check", url: checkUrl(mint, size) }]],
  });
}

export function formatList(watches: WatchRow[]): OutMessage {
  if (!watches.length) return { text: "No watches yet. Use /watch &lt;mint&gt; [size]." };
  const lines = watches.map((w) => {
    const base = w.baselineLossPct === null ? "no route" : lossText(w.baselineLossPct);
    const last = w.lastLossPct === null ? "no route" : lossText(w.lastLossPct);
    return `<b>${tokenLabel(w.symbol, w.mint)}</b> ${usd(w.sizeUsd)}: baseline ${base}, last ${last}\n<code>${w.mint}</code>`;
  });
  return { text: [`Watching ${watches.length} of ${WATCHES_PER_CHAT}:`, ...lines, "", "/unwatch &lt;mint&gt; to stop."].join("\n") };
}

const safely = (p: Promise<void>): Promise<void> =>
  p.catch((e) => console.warn(`telegram update failed: ${e instanceof Error ? e.message : "unknown"}`));

export async function handleUpdate(b: BotContext, update: TgUpdate): Promise<UpdateResult> {
  const cb = update.callback_query;
  if (cb) {
    const chatId = cb.message?.chat?.id;
    const answer = (text: string) => ({ reply: { method: "answerCallbackQuery", callback_query_id: cb.id, text } });
    if (typeof chatId !== "number" || !cb.data) return answer("");
    const [kind, mint = "", rawSize] = cb.data.split(":");
    if (!MINT_PATTERN.test(mint)) return answer("");
    if (kind === "w") {
      const size = parseSize(rawSize) ?? DEFAULT_SIZE_USD;
      return { ...answer("Setting up the watch"), work: safely(doWatch(b, chatId, mint, size)) };
    }
    if (kind === "c") {
      const size = parseSize(rawSize) ?? DEFAULT_SIZE_USD;
      return { ...answer("Checking"), work: safely(doCheck(b, chatId, mint, size)) };
    }
    if (kind === "u") {
      const removed = await b.check.repo.deleteWatch(String(chatId), mint);
      return answer(removed ? "Stopped watching" : "Not watching this token");
    }
    return answer("");
  }

  const msg = update.message;
  const chatId = msg?.chat?.id;
  if (!msg || typeof chatId !== "number" || typeof msg.text !== "string") return {};
  const isPrivate = msg.chat?.type === undefined || msg.chat.type === "private";
  const cmd = parseCommand(msg.text);
  switch (cmd.kind) {
    case "help":
      return { reply: respond(chatId, { text: HELP_TEXT }) };
    case "check":
      return { work: safely(doCheck(b, chatId, cmd.mint, cmd.size)) };
    case "lookup":
      return { work: safely(doLookup(b, chatId, cmd.query, cmd.size)) };
    case "watch":
      return { work: safely(doWatch(b, chatId, cmd.mint, cmd.size)) };
    case "unwatch": {
      const removed = await b.check.repo.deleteWatch(String(chatId), cmd.mint);
      return { reply: respond(chatId, { text: removed ? "Stopped watching that token." : "This chat is not watching that token." }) };
    }
    case "list":
      return { reply: respond(chatId, formatList(await b.check.repo.listWatches(String(chatId)))) };
    case "usage":
      return { reply: respond(chatId, { text: cmd.text }) };
    case "unknown":
      return isPrivate ? { reply: respond(chatId, { text: SHORT_HELP }) } : {};
    default:
      return {};
  }
}
