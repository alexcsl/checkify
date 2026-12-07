import { describe, expect, it } from "vitest";
import type { MarketSnapshot } from "@checkify/core";
import { createApp } from "../src/app.ts";
import { RATE_LIMIT_PER_MINUTE } from "../src/check.ts";
import type { CheckResponse } from "../src/check.ts";
import type { Env } from "../src/env.ts";
import type { WatchRow } from "../src/repo.ts";
import {
  HELP_TEXT, WATCHES_GLOBAL, WATCHES_PER_CHAT, escapeHtml, formatCheck, parseCommand, safeEqual,
} from "../src/telegram.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const SECRET = "test-webhook-secret";
const TOKEN = "123456:test-token";
const OTHER = "So11111111111111111111111111111111111111112";
const env = { ...testEnv, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_WEBHOOK_SECRET: SECRET } as Env;

interface TgSent {
  method: string;
  body: Record<string, any>;
}

function setup(over: { snapshot?: MarketSnapshot; tgStatus?: number; tgBody?: unknown } = {}) {
  const repo = memoryRepo();
  const sent: TgSent[] = [];
  const urls: string[] = [];
  const snapshot = over.snapshot ?? recorded(BONK).snapshot;
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    urls.push(url);
    const m = url.match(/^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/);
    if (!m) return new Response("{}", { status: 404 });
    sent.push({ method: m[1]!, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(over.tgBody ?? { ok: true, result: {} }), { status: over.tgStatus ?? 200 });
  };
  const app = createApp({
    repo: () => repo,
    now: () => NOW,
    fetch: fakeFetch,
    fetchSnapshot: async (mint) => ({ ...snapshot, mint }),
  });
  const post = async (update: unknown, secret: string | null = SECRET, e: Env = env) => {
    const pending: Promise<unknown>[] = [];
    const exec = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} };
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (secret !== null) headers["x-telegram-bot-api-secret-token"] = secret;
    const res = await app.request(
      "/telegram/webhook",
      { method: "POST", headers, body: typeof update === "string" ? update : JSON.stringify(update) },
      e,
      exec as unknown as ExecutionContext,
    );
    await Promise.all(pending);
    return res;
  };
  let nextId = 1;
  const message = (text: string, chatId = 42, type = "private") =>
    post({ update_id: nextId++, message: { message_id: nextId, chat: { id: chatId, type }, text } });
  const callback = (data: string, chatId = 42) =>
    post({ update_id: nextId++, callback_query: { id: `cb${nextId}`, data, message: { chat: { id: chatId, type: "private" } } } });
  return { repo, sent, urls, post, message, callback };
}

const watchRow = (chatId: string, mint: string, over: Partial<WatchRow> = {}): WatchRow => ({
  chatId, mint, sizeUsd: 500, symbol: "TKN", baselineLossPct: 2, baselineVerdict: "holds", lastLossPct: 2,
  createdAt: NOW, lastCheckedAt: NOW, lastAlertedAt: null, ...over,
});
const mintN = (i: number) => `Mint${String(i).padStart(3, "0")}${"1".repeat(33)}`;

describe("webhook secret", () => {
  it("rejects a missing or wrong secret header and does nothing", async () => {
    const { post, sent, repo } = setup();
    const update = { message: { chat: { id: 1, type: "private" }, text: `/check ${BONK}` } };
    expect((await post(update, null)).status).toBe(401);
    expect((await post(update, "wrong")).status).toBe(401);
    expect((await post(update, `${SECRET}x`)).status).toBe(401);
    expect(sent).toHaveLength(0);
    expect(repo.checks).toHaveLength(0);
  });

  it("rejects everything when no secret is configured", async () => {
    const { post } = setup();
    const res = await post({ message: { chat: { id: 1 }, text: "/help" } }, "", { ...env, TELEGRAM_WEBHOOK_SECRET: undefined });
    expect(res.status).toBe(401);
  });

  it("compares secrets in full", async () => {
    expect(await safeEqual("abc", "abc")).toBe(true);
    expect(await safeEqual("abc", "abd")).toBe(false);
    expect(await safeEqual("abc", "abcd")).toBe(false);
  });

  it("answers 200 to a malformed body with a valid secret", async () => {
    const { post } = setup();
    expect((await post("not json")).status).toBe(200);
  });
});

describe("parseCommand", () => {
  it("parses commands with and without the bot username suffix", () => {
    expect(parseCommand(`/check ${BONK}`)).toEqual({ kind: "check", mint: BONK, size: 500 });
    expect(parseCommand(`/check@Checkify_SOL_Bot ${BONK} 1000`)).toEqual({ kind: "check", mint: BONK, size: 1000 });
    expect(parseCommand(`/CHECK@checkify_sol_bot ${BONK}`)).toEqual({ kind: "check", mint: BONK, size: 500 });
    expect(parseCommand(`/check@OtherBot ${BONK}`)).toEqual({ kind: "ignore" });
    expect(parseCommand(`/watch ${BONK} $1,500`)).toEqual({ kind: "watch", mint: BONK, size: 1500 });
    expect(parseCommand(`/unwatch@Checkify_SOL_Bot ${BONK}`)).toEqual({ kind: "unwatch", mint: BONK });
    expect(parseCommand("/start")).toEqual({ kind: "help" });
    expect(parseCommand("/help@Checkify_SOL_Bot")).toEqual({ kind: "help" });
    expect(parseCommand("/list")).toEqual({ kind: "list" });
    expect(parseCommand("/foo")).toEqual({ kind: "unknown" });
  });

  it("treats a pasted mint as a check, with an optional size", () => {
    expect(parseCommand(`  ${BONK}  `)).toEqual({ kind: "check", mint: BONK, size: 500 });
    expect(parseCommand(`${BONK} 250`)).toEqual({ kind: "check", mint: BONK, size: 250 });
    expect(parseCommand(`${BONK} is this safe to buy`)).toEqual({ kind: "unknown" });
    expect(parseCommand("hello")).toEqual({ kind: "unknown" });
    expect(parseCommand(`https://pump.fun/coin/${BONK}`)).toEqual({ kind: "lookup", query: `https://pump.fun/coin/${BONK}`, size: 500 });
    expect(parseCommand(`dexscreener.com/solana/${BONK} 250`)).toEqual({ kind: "lookup", query: `dexscreener.com/solana/${BONK}`, size: 250 });
    expect(parseCommand("/check bonk")).toEqual({ kind: "lookup", query: "bonk", size: 500 });
    expect(parseCommand("/check dog wif hat $1,000")).toEqual({ kind: "lookup", query: "dog wif hat", size: 1000 });
  });

  it("returns usage for a missing mint or a bad size", () => {
    expect(parseCommand("/check").kind).toBe("usage");
    expect(parseCommand("/check <b>").kind).toBe("usage");
    expect(parseCommand("/check bonk 5").kind).toBe("usage");
    expect(parseCommand(`/check ${BONK} 5`).kind).toBe("usage");
    expect(parseCommand(`/watch ${BONK} abc`).kind).toBe("usage");
    expect(parseCommand("/unwatch").kind).toBe("usage");
  });
});

describe("/start and /help", () => {
  it("replies in the webhook response with the help text", async () => {
    const { message, sent } = setup();
    for (const cmd of ["/start", "/help", "/help@Checkify_SOL_Bot"]) {
      const res = await message(cmd);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ method: "sendMessage", chat_id: 42, parse_mode: "HTML", text: HELP_TEXT });
    }
    expect(HELP_TEXT).toContain("Data: CoinGecko. Quotes: Jupiter. Not financial advice.");
    expect(sent).toHaveLength(0);
  });
});

describe("/check", () => {
  it("runs the check and sends a compact HTML result with buttons", async () => {
    const { message, sent, repo } = setup();
    const res = await message(`/check@Checkify_SOL_Bot ${BONK}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    const { method, body } = sent[0]!;
    expect(method).toBe("sendMessage");
    expect(body.chat_id).toBe(42);
    expect(body.parse_mode).toBe("HTML");
    expect(body.text).toContain("Bonk");
    expect(body.text).toContain("Put in $500, get back $499.41 (-0.1%)");
    expect(body.text).toContain("At 3x: put in $1,500, get back $1,496.41 (-0.2%)");
    expect(body.text).toContain("Confidence: ");
    expect(body.text).toContain("Powered by CoinGecko");
    const url = `https://usecheckify.vercel.app/#/?mint=${BONK}&size=500`;
    expect(body.text).toContain(`href="${url.replace("&", "&amp;")}"`);
    expect(body.reply_markup.inline_keyboard).toEqual([[
      { text: "Watch exit cost", callback_data: `w:${BONK}:500` },
      { text: "Open full check", url },
    ]]);
    expect(Buffer.byteLength(`w:${BONK}:100000`)).toBeLessThanOrEqual(64);
    expect(repo.checks).toHaveLength(1);
    expect(repo.counters.get("telegram_checks")).toBe(1);
  });

  it("treats a pasted mint as a check", async () => {
    const { message, sent } = setup();
    await message(`${BONK} 1000`);
    expect(sent[0]!.body.reply_markup.inline_keyboard[0][0].callback_data).toBe(`w:${BONK}:1000`);
  });

  it("escapes HTML in token names and symbols", async () => {
    const snap = recorded(BONK).snapshot;
    const { message, sent } = setup({ snapshot: { ...snap, token: { ...snap.token!, symbol: "<b>X&Y</b>", name: "<a href=x>pwn</a>" } } });
    await message(`/check ${BONK}`);
    const text: string = sent[0]!.body.text;
    expect(text).toContain("&lt;b&gt;X&amp;Y&lt;/b&gt;");
    expect(text).toContain("&lt;a href=x&gt;pwn&lt;/a&gt;");
    expect(text).not.toContain("<a href=x>");
    expect(escapeHtml(`"'<>&`)).toBe("&quot;'&lt;&gt;&amp;");
  });

  it("rate limits per chat, keyed by chat id", async () => {
    const { message, sent } = setup();
    for (let i = 0; i <= RATE_LIMIT_PER_MINUTE; i++) await message(`/check ${BONK} ${100 + i}`, 7);
    expect(sent.at(-1)!.body.text).toMatch(/^Too many checks from this chat\. Try again in \d+ seconds\.$/);
    expect(sent.slice(0, -1).every((s) => String(s.body.text).includes("Put in"))).toBe(true);
    await message(`/check ${BONK} 999`, 8);
    expect(sent.at(-1)!.body.text).toContain("Put in");
  });

  it("reports a mint with no pools", async () => {
    const snap = recorded(BONK).snapshot;
    const { message, sent } = setup({ snapshot: { ...snap, pools: [] } });
    await message(`/check ${BONK}`);
    expect(sent[0]!.body.text).toBe("No pools were found for this mint on Solana.");
  });

  it("handles a Telegram 400 chat not found without failing the webhook", async () => {
    const { message, sent } = setup({ tgStatus: 400, tgBody: { ok: false, error_code: 400, description: "Bad Request: chat not found" } });
    const res = await message(`/check ${BONK}`, 0);
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("lists up to three deciding reasons and leaves out context-only signals", () => {
    const base = recorded(BONK).snapshot;
    const sig = (id: string, status: string, reason: string) =>
      ({ id, status, reason, value: null, threshold: "", source: "coingecko", endpoint: "" });
    const r = {
      mint: BONK, sizeUsd: 500, verdict: "fails", confidence: "high", roundTrips: base.roundTrips,
      signals: [
        sig("volume_concentration", "fail", "Context only."),
        sig("launch_bundle", "fail", "Bundle context."),
        sig("exit_cost", "fail", "Exit is expensive."),
        sig("pool_depth", "caution", "Pool is thin."),
        sig("authorities", "pass", "Authorities renounced."),
        sig("wash_trading", "fail", "Wash trading."),
        sig("holder_concentration", "caution", "Holders concentrated."),
      ],
      token: { symbol: "BONK", name: "Bonk" },
    } as unknown as CheckResponse;
    const text = formatCheck(r).text;
    expect(text).toContain("- Exit is expensive.");
    expect(text).toContain("- Wash trading.");
    expect(text).toContain("- Pool is thin.");
    expect(text).not.toContain("Holders concentrated.");
    expect(text).not.toContain("Context only.");
    expect(text).not.toContain("Bundle context.");
    expect(text).not.toContain("Authorities renounced.");
  });

  it("says there is no single sell route when a size exceeds pool depth", () => {
    const r = {
      mint: BONK, sizeUsd: 500, verdict: "fails", confidence: "high", signals: [],
      roundTrips: [
        { multiplier: 1, inUsd: 500, outUsd: 480.5, lossPct: 3.9, buyRoute: [], sellRoute: [], quotedAt: "" },
        { multiplier: 3, inUsd: 1500, outUsd: null, lossPct: null, sellLimit: "exceeds_depth", buyRoute: [], sellRoute: [], quotedAt: "" },
      ],
      token: { symbol: "BONK", name: "Bonk" },
    } as unknown as CheckResponse;
    const text = formatCheck(r).text;
    expect(text).toContain("Put in $500, get back $480.50 (-3.9%)");
    expect(text).toContain("At 3x: put in $1,500: No single sell route at this size right now.");
    expect(text).not.toContain("NaN");
    expect(text).not.toContain("$0.00");
  });

  it("floors dollars back to the cent so $499.996 shows $499.99 instead of $500", () => {
    const trip = (multiplier: number, inUsd: number, outUsd: number, lossPct: number) => ({
      multiplier, inUsd, outUsd, lossPct, buyRoute: [], sellRoute: [], quotedAt: "2026-12-04T00:00:00Z",
    });
    const r = {
      mint: BONK, sizeUsd: 500, verdict: "holds", confidence: "high", signals: [],
      roundTrips: [trip(1, 500, 499.996, 0.0008), trip(3, 1500, 1499.996, 0.0003)],
      token: { symbol: "BONK", name: "Bonk" },
    } as unknown as CheckResponse;
    const text = formatCheck(r).text;
    expect(text).toContain("Put in $500, get back $499.99");
    expect(text).toContain("At 3x: put in $1,500, get back $1,499.99");
    expect(text).not.toContain("get back $500");
  });

  it("states the safe exit size from the round trips", () => {
    const trip = (multiplier: number, inUsd: number, lossPct: number) => ({
      multiplier, inUsd, outUsd: inUsd * (1 - lossPct / 100), lossPct, buyRoute: [], sellRoute: [], quotedAt: "2026-12-04T00:00:00Z",
    });
    const r = {
      mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", sizeUsd: 1000, verdict: "caution", confidence: "high", signals: [],
      roundTrips: [trip(0.5, 500, 1), trip(1, 1000, 3), trip(3, 3000, 11)], token: { symbol: "X", name: "X" },
    } as unknown as CheckResponse;
    expect(formatCheck(r).text).toContain("Safe exit size: about $1,500 with 5% or less lost");
  });
});

describe("/watch, /unwatch, /list", () => {
  it("stores a watch with the 1x baseline and confirms it", async () => {
    const { message, sent, repo } = setup();
    await message(`/watch ${BONK}`);
    expect(repo.watches).toHaveLength(1);
    expect(repo.watches[0]).toMatchObject({
      chatId: "42", mint: BONK, sizeUsd: 500, symbol: "Bonk", baselineVerdict: repo.checks[0]!.verdict,
      createdAt: NOW, lastCheckedAt: NOW, lastAlertedAt: null,
    });
    expect(repo.watches[0]!.baselineLossPct).toBeCloseTo(0.11632, 4);
    const text: string = sent[0]!.body.text;
    expect(text).toContain("Watching <b>Bonk</b> at $500.");
    expect(text).toContain("Baseline: put in $500, get back $499.41 (-0.1%)");
    expect(sent[0]!.body.reply_markup.inline_keyboard[0][0]).toEqual({ text: "Unwatch", callback_data: `u:${BONK}` });
  });

  it("limits watches per chat but allows re-watching a token already watched", async () => {
    const { message, sent, repo } = setup();
    for (let i = 0; i < WATCHES_PER_CHAT - 1; i++) repo.watches.push(watchRow("42", mintN(i)));
    repo.watches.push(watchRow("42", BONK, { sizeUsd: 100 }));
    await message(`/watch ${OTHER}`);
    expect(sent.at(-1)!.body.text).toContain(`already watches ${WATCHES_PER_CHAT} tokens`);
    expect(repo.watches).toHaveLength(WATCHES_PER_CHAT);
    expect(repo.checks).toHaveLength(0);

    await message(`/watch ${BONK} 250`);
    expect(repo.watches).toHaveLength(WATCHES_PER_CHAT);
    expect(repo.watches.find((w) => w.mint === BONK)!.sizeUsd).toBe(250);
  });

  it("enforces the global watch cap", async () => {
    const { message, sent, repo } = setup();
    for (let i = 0; i < WATCHES_GLOBAL; i++) repo.watches.push(watchRow(String(1000 + i), BONK));
    await message(`/watch ${BONK}`);
    expect(sent.at(-1)!.body.text).toContain("as many tokens as it can");
    expect(repo.watches).toHaveLength(WATCHES_GLOBAL);
  });

  it("unwatches and lists", async () => {
    const { message, repo } = setup();
    repo.watches.push(watchRow("42", BONK, { symbol: "<i>B</i>", baselineLossPct: 1.25, lastLossPct: null }));
    const list = (await (await message("/list")).json()) as { text: string };
    expect(list.text).toContain("Watching 1 of 10:");
    expect(list.text).toContain("<b>&lt;i&gt;B&lt;/i&gt;</b> $500: baseline -1.3%, last no route");
    expect(list.text).toContain(`<code>${BONK}</code>`);

    const gone = (await (await message(`/unwatch ${BONK}`)).json()) as { text: string };
    expect(gone.text).toBe("Stopped watching that token.");
    expect(repo.watches).toHaveLength(0);
    const again = (await (await message(`/unwatch ${BONK}`)).json()) as { text: string };
    expect(again.text).toBe("This chat is not watching that token.");
    expect(((await (await message("/list")).json()) as { text: string }).text).toContain("No watches yet.");
  });
});

describe("callback buttons", () => {
  it("Watch button answers the callback and creates the watch", async () => {
    const { callback, sent, repo } = setup();
    const res = await callback(`w:${BONK}:1000`);
    expect(await res.json()).toMatchObject({ method: "answerCallbackQuery", text: "Setting up the watch" });
    expect(repo.watches).toMatchObject([{ chatId: "42", mint: BONK, sizeUsd: 1000 }]);
    expect(sent.at(-1)!.body.text).toContain("Watching");
  });

  it("Unwatch button removes the watch", async () => {
    const { callback, repo } = setup();
    repo.watches.push(watchRow("42", BONK));
    const res = await callback(`u:${BONK}`);
    expect(await res.json()).toMatchObject({ method: "answerCallbackQuery", text: "Stopped watching" });
    expect(repo.watches).toHaveLength(0);
  });

  it("answers unknown callback data without doing anything", async () => {
    const { callback, sent, repo } = setup();
    expect(await (await callback("x:junk")).json()).toMatchObject({ method: "answerCallbackQuery", text: "" });
    expect(sent).toHaveLength(0);
    expect(repo.checks).toHaveLength(0);
  });
});

describe("unknown text", () => {
  it("replies with short help in private chats and stays quiet in groups", async () => {
    const { message } = setup();
    const priv = (await (await message("gm")).json()) as { text: string };
    expect(priv.text).toContain("/help");
    expect(await (await message("gm", -100, "supergroup")).json()).toEqual({ ok: true });
    expect(await (await message(`/check@OtherBot ${BONK}`, -100, "group")).json()).toEqual({ ok: true });
  });
});
