import { isAddress } from "@solana/addresses";
import type { Context, Hono } from "hono";
import { ATTRIBUTION, baseAssetMessage, BLINK_IP_SCALE, buyable, MINT_PATTERN, parseSize, performCheck } from "./check.ts";
import type { CheckContext, CheckResponse, Gateable } from "./check.ts";
import type { Env } from "./env.ts";
import type { Repo } from "./repo.ts";
import { buildSwap, NOT_BUYABLE_MESSAGE } from "./swap.ts";

export { buyable };
export type { Gateable };

export const WEB_URL = "https://usecheckify.vercel.app";
export const ACTION_ICON = `${WEB_URL}/og.png`;
export const ACTION_VERSION = "2.4";
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const BUY_SIZES_USD = [25, 100, 500] as const;
export const RECENT_VERDICT_MS = 60_000;

const VERDICT_TEXT = {
  holds: "Market holds",
  caution: "Caution",
  fails: "Market fails",
  insufficient: "Not verified",
} as const;

export const ACTION_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
  "access-control-allow-headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids, X-Action-Version, X-Blockchain-Ids",
  "access-control-expose-headers": "X-Action-Version, X-Blockchain-Ids",
  "x-action-version": ACTION_VERSION,
  "x-blockchain-ids": SOLANA_MAINNET,
};

interface ActionsDeps {
  ctxFor: (env: Env) => CheckContext;
  repoFor: (env: Env) => Repo;
  now: () => number;
  fetch?: typeof fetch;
}

function backCents(n: number): string {
  return `$${(Math.floor(n * 100 + 1e-6) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function money(n: number): string {
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2 })}`;
}

export function receiptUrl(mint: string, sizeUsd: number): string {
  return `${WEB_URL}/#/?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
}

export function describeCheck(r: CheckResponse): { title: string; description: string } {
  const name = r.token?.symbol ? r.token.symbol.replace(/^\$/, "") : `${r.mint.slice(0, 4)}...${r.mint.slice(-4)}`;
  const main = (r.roundTrips ?? []).find((t) => t.multiplier === 1) ?? r.roundTrips?.[0] ?? null;
  const exit = !main
    ? "No live exit quote was available for this size."
    : main.outUsd === null || main.lossPct === null
      ? "Selling this size straight back has no single route at current pool depth."
      : `Buying ${money(main.inUsd)} and selling straight back returns ${backCents(main.outUsd)} (${main.lossPct > 0 ? "-" : ""}${Math.abs(main.lossPct).toFixed(Math.abs(main.lossPct) < 1 ? 2 : 1)}%).`;
  const failing = r.signals.filter((s) => s.status === "fail").map((s) => s.reason);
  const why = failing.length > 0 ? ` Failed: ${failing.slice(0, 2).join(" ")}` : "";
  const gate = buyable(r) ? "" : " Checkify does not offer a buy on this verdict.";
  return {
    title: `Checkify: ${name}, ${VERDICT_TEXT[r.verdict]}`,
    description: `${exit}${why}${gate} Full receipt: ${receiptUrl(r.mint, r.sizeUsd)} . ${ATTRIBUTION.text}, quotes from Jupiter.`,
  };
}

function actionError(c: Context, message: string, status: 400 | 403 | 422 | 429 | 500 | 502 | 503) {
  return c.json({ message }, status, ACTION_HEADERS);
}

function guarded(handler: (c: Context<{ Bindings: Env }>) => Promise<Response>) {
  return async (c: Context<{ Bindings: Env }>) => {
    try {
      return await handler(c);
    } catch (err) {
      console.error("action failed", err instanceof Error ? err.message : String(err));
      return actionError(c, "Something went wrong on our side. Try again in a minute.", 500);
    }
  };
}

export function registerActions(app: Hono<{ Bindings: Env }>, deps: ActionsDeps) {
  const ipOf = (req: Request) => req.headers.get("cf-connecting-ip") ?? "local";

  app.options("/actions.json", (c) => c.body(null, 204, ACTION_HEADERS));
  app.options("/actions/check", (c) => c.body(null, 204, ACTION_HEADERS));

  app.get("/actions.json", (c) =>
    c.json({ rules: [{ pathPattern: "/actions/**", apiPath: "/actions/**" }] }, 200, ACTION_HEADERS),
  );

  app.get("/actions/check", guarded(async (c) => {
    const mint = c.req.query("mint") ?? "";
    if (!MINT_PATTERN.test(mint)) return actionError(c, "Add ?mint=<Solana token mint> to the Blink URL.", 400);
    const size = parseSize(c.req.query("size"));
    if (size === null) return actionError(c, "Pick a size between $10 and $100,000.", 400);
    const outcome = await performCheck(deps.ctxFor(c.env), mint, size, ipOf(c.req.raw), { ipScale: BLINK_IP_SCALE });
    if (outcome.status === "rate_limited") return actionError(c, "Too many checks right now. Try again in a minute.", 429);
    if (outcome.status === "not_found") return actionError(c, "No Solana market was found for this token.", 422);
    if (outcome.status === "error" && outcome.code === "base_asset") {
      return c.json({ error: "base_asset", message: outcome.message }, 422, ACTION_HEADERS);
    }
    if (outcome.status !== "ok") return actionError(c, "The check could not run right now. Try again in a minute.", 502);
    const r = outcome.body;
    const { title, description } = describeCheck(r);
    const base = new URL(c.req.url);
    const href = (sizeUsd: number) => `${base.origin}/actions/check?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
    const ok = buyable(r);
    return c.json(
      {
        type: "action",
        icon: ACTION_ICON,
        title,
        description,
        label: ok ? "Buy with SOL" : "Buy not offered",
        disabled: !ok,
        ...(ok
          ? {
              links: {
                actions: [
                  ...BUY_SIZES_USD.map((s) => ({ type: "transaction", label: `Buy ${money(s)}`, href: href(s) })),
                  {
                    type: "transaction",
                    label: "Buy",
                    href: `${base.origin}/actions/check?mint=${encodeURIComponent(mint)}&size={amount}`,
                    parameters: [{ type: "number", name: "amount", label: "USD amount (10 to 100,000)", required: true, min: 10, max: 100_000 }],
                  },
                ],
              },
            }
          : {}),
      },
      200,
      ACTION_HEADERS,
    );
  }));

  app.post("/actions/check", guarded(async (c) => {
    const mint = c.req.query("mint") ?? "";
    if (!MINT_PATTERN.test(mint)) return actionError(c, "This Blink is missing a token mint.", 400);
    const size = parseSize(c.req.query("size"));
    if (size === null) return actionError(c, "Pick a size between $10 and $100,000.", 400);
    let account: unknown = null;
    try {
      account = ((await c.req.json()) as { account?: unknown } | null)?.account;
    } catch {
      return actionError(c, "The wallet did not send an account.", 400);
    }
    if (typeof account !== "string" || !isAddress(account)) return actionError(c, "The wallet did not send a valid account.", 400);
    const baseMsg = baseAssetMessage(mint);
    if (baseMsg) return c.json({ error: "base_asset", message: baseMsg }, 422, ACTION_HEADERS);

    const ip = ipOf(c.req.raw);
    const client = `blink-account:${account}`;
    const since = new Date(deps.now() - RECENT_VERDICT_MS).toISOString();
    const recent = (await deps.repoFor(c.env).latestVerdicts([mint], since))[0];
    if (!(recent && recent.sizeUsd >= size && buyable(recent))) {
      const check = await performCheck(deps.ctxFor(c.env), mint, size, ip, { client, ipScale: BLINK_IP_SCALE });
      if (check.status === "rate_limited") return actionError(c, "Too many checks right now. Try again in a minute.", 429);
      if (check.status === "not_found") return actionError(c, "No Solana market was found for this token.", 422);
      if (check.status === "error" && check.code === "base_asset") {
        return c.json({ error: "base_asset", message: check.message }, 422, ACTION_HEADERS);
      }
      if (check.status !== "ok") return actionError(c, "The check could not run right now. Try again in a minute.", 502);
      if (!buyable(check.body)) {
        return actionError(c, `This token's check is ${VERDICT_TEXT[check.body.verdict]} at ${money(size)}. Checkify does not build buys on it.`, 403);
      }
    }

    const swap = await buildSwap(
      { env: c.env, repo: deps.repoFor(c.env), now: deps.now, fetch: deps.fetch, check: deps.ctxFor(c.env) },
      { side: "buy", mint, sizeUsd: size, userPublicKey: account },
      ip,
      client,
      BLINK_IP_SCALE,
    );
    switch (swap.status) {
      case "ok": {
        const fee = swap.body.quote.feeBps > 0 ? ` Includes a ${swap.body.quote.feeBps / 100}% Checkify fee.` : "";
        return c.json(
          {
            type: "transaction",
            transaction: swap.body.transaction,
            message: `Buying about ${money(size)} of this token with SOL via Jupiter, ${swap.body.quote.slippageBps / 100}% max slippage.${fee}`,
          },
          200,
          ACTION_HEADERS,
        );
      }
      case "invalid":
        return actionError(c, "This token or size cannot be bought through Checkify.", 400);
      case "not_buyable":
        return actionError(c, NOT_BUYABLE_MESSAGE, 403);
      case "rate_limited":
        return actionError(c, "Too many swaps right now. Try again in a minute.", 429);
      case "no_route":
        return actionError(c, "Jupiter found no route for this token at this size.", 422);
      default:
        return actionError(c, "Could not build the swap right now. Try again in a minute.", swap.busy ? 503 : 502);
    }
  }));
}
