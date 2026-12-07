import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ATTRIBUTION, DEFAULT_SIZE_USD, MAX_SIZE_USD, MIN_SIZE_USD, MINT_PATTERN, performCheck } from "./check.ts";
import type { CheckContext, CheckResponse } from "./check.ts";
import { nullablePct } from "./money.ts";
import { performResolve } from "./resolve.ts";

export function toToolOutput(r: CheckResponse) {
  return {
    mint: r.mint,
    token: r.token,
    sizeUsd: r.sizeUsd,
    verdict: r.verdict,
    confidence: r.confidence,
    exitTest: (r.roundTrips ?? []).map((t) => ({
      multiplier: t.multiplier,
      inUsd: t.inUsd,
      outUsd: t.outUsd,
      lossPct: nullablePct(t.lossPct),
      ...(t.sellLimit ? { sellLimit: t.sellLimit } : {}),
    })),
    signals: r.signals.map((s) => ({
      id: s.id,
      status: s.status,
      value: s.value,
      threshold: s.threshold,
      reason: s.reason,
    })),
    sample: r.sample,
    asOf: r.asOf,
    engineVersion: r.engineVersion,
    policyVersion: r.policyVersion,
    attribution: `${ATTRIBUTION.text} (${ATTRIBUTION.url})`,
  };
}

const text = (message: string, isError = false) => ({
  content: [{ type: "text" as const, text: message }],
  ...(isError ? { isError: true } : {}),
});

export function buildMcpServer(ctx: CheckContext, ip: string): McpServer {
  const server = new McpServer({ name: "checkify", version: "0.1.0" });
  server.registerTool(
    "check_token",
    {
      title: "Check a Solana token",
      description:
        "Scores a Solana token for exit liquidity and wash-trading signals. Returns a verdict (holds, caution, fails, insufficient), " +
        "confidence, simulated round-trip exit tests, and per-signal reasons. Not financial advice. " +
        "Free calls are rate limited per IP. Agents can skip that limit by paying 0.01 USDC on Solana per check via x402 " +
        "at GET /x402/check?mint=<mint>&size=<usd> on this host (HTTP 402 returns the payment requirements).",
      inputSchema: z.object({
        mint: z.string().regex(MINT_PATTERN).describe("Solana token mint address (base58)"),
        sizeUsd: z.number().min(MIN_SIZE_USD).max(MAX_SIZE_USD).optional()
          .describe(`Intended trade size in USD, default ${DEFAULT_SIZE_USD}`),
      }),
    },
    async ({ mint, sizeUsd }) => {
      const outcome = await performCheck(ctx, mint, Math.round(sizeUsd ?? DEFAULT_SIZE_USD), ip);
      if (outcome.status === "not_found") return text("No pools were found for this mint on Solana.", true);
      if (outcome.status === "rate_limited") return text(`Rate limited. Retry in ${outcome.retryAfterSec} seconds.`, true);
      if (outcome.status === "error") return text("The check could not be completed. Try again shortly.", true);
      const output = toToolOutput(outcome.body);
      return { content: [{ type: "text" as const, text: JSON.stringify(output) }], structuredContent: output };
    },
  );
  server.registerTool(
    "resolve_token",
    {
      title: "Find a Solana token mint",
      description:
        "Turns a pump.fun, DexScreener, Birdeye, GeckoTerminal, Solscan or Jupiter link, a pool address, or a ticker or name " +
        "into a Solana token mint for check_token. Returns either one mint or up to six candidates ranked by pool liquidity.",
      inputSchema: z.object({
        query: z.string().min(1).max(300).describe("A link, pool address, mint, ticker or token name"),
      }),
    },
    async ({ query }) => {
      const outcome = await performResolve({ env: ctx.env, repo: ctx.repo, now: ctx.now, fetch: ctx.fetch }, query, ip);
      if (outcome.status === "invalid" || outcome.status === "not_found") return text("No Solana token matched that query.", true);
      if (outcome.status === "rate_limited") return text(`Rate limited. Retry in ${outcome.retryAfterSec} seconds.`, true);
      if (outcome.status === "error") return text("The lookup could not be completed. Try again shortly.", true);
      const output = { ...outcome.body, attribution: `${ATTRIBUTION.text} (${ATTRIBUTION.url})` };
      return { content: [{ type: "text" as const, text: JSON.stringify(output) }], structuredContent: output };
    },
  );
  return server;
}
