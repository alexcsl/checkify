import type { Hono } from "hono";
import { cors } from "hono/cors";
import { baseAssetMessage, countPaidCheck, logCheck, MINT_PATTERN, parseSize, sha256Hex } from "./check.ts";
import type { CheckContext, CheckOutcome, CheckResponse } from "./check.ts";
import type { Env } from "./env.ts";
import { USDC_MINT } from "./swap.ts";

export const X402_VERSION = 2;
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const DEFAULT_FACILITATOR_URL = "https://facilitator.payai.network";
export const PRICE_BASE_UNITS = "10000";
export const MAX_TIMEOUT_SECONDS = 60;
export const PAID_CHECK_PATH = "/x402/check";
const FEE_PAYER_TTL_MS = 10 * 60_000;
const FACILITATOR_TIMEOUT_MS = 20_000;

export interface PaymentRequirements {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { feePayer: string };
}

export interface PaymentRequired {
  x402Version: number;
  error?: string;
  resource: { url: string; description: string; mimeType: string };
  accepts: PaymentRequirements[];
}

export interface PaymentPayload {
  x402Version: number;
  accepted: Record<string, unknown>;
  payload: { transaction: string } & Record<string, unknown>;
  resource?: unknown;
  extensions?: unknown;
}

export interface VerifyResponse {
  isValid: boolean;
  invalidReason?: string;
  payer?: string;
}

export interface SettleResponse {
  success: boolean;
  transaction: string;
  network: string;
  payer?: string;
  errorReason?: string;
}

interface SupportedKind {
  x402Version: number;
  scheme: string;
  network: string;
  extra?: { feePayer?: string };
}

export function encodeHeader(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function decodePaymentHeader(raw: string | null | undefined): PaymentPayload | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    const bin = atob(raw.trim());
    parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Partial<PaymentPayload>;
  if (typeof p.x402Version !== "number") return null;
  if (!p.accepted || typeof p.accepted !== "object") return null;
  if (!p.payload || typeof p.payload !== "object" || typeof p.payload.transaction !== "string" || !p.payload.transaction) return null;
  return p as PaymentPayload;
}

export function matchesRequirements(accepted: Record<string, unknown>, req: PaymentRequirements): boolean {
  return (
    accepted.scheme === req.scheme &&
    accepted.network === req.network &&
    accepted.amount === req.amount &&
    accepted.asset === req.asset &&
    accepted.payTo === req.payTo
  );
}

export function buildRequirements(payTo: string, feePayer: string): PaymentRequirements {
  return {
    scheme: "exact",
    network: SOLANA_MAINNET,
    amount: PRICE_BASE_UNITS,
    asset: USDC_MINT,
    payTo,
    maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
    extra: { feePayer },
  };
}

export function buildPaymentRequired(url: string, req: PaymentRequirements, error?: string): PaymentRequired {
  return {
    x402Version: X402_VERSION,
    ...(error ? { error } : {}),
    resource: {
      url,
      description: "Checkify exit-liquidity and wash-trading check for one Solana token, 0.01 USDC, no per-IP rate limit",
      mimeType: "application/json",
    },
    accepts: [req],
  };
}

export interface Facilitator {
  feePayer(): Promise<string>;
  verify(payload: PaymentPayload, req: PaymentRequirements): Promise<VerifyResponse>;
  settle(payload: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse>;
}

const feePayerCache = new Map<string, { feePayer: string; expiresAt: number }>();

export function httpFacilitator(baseUrl: string, fetchFn: typeof fetch = fetch, now: () => number = Date.now): Facilitator {
  const base = baseUrl.replace(/\/+$/, "");
  const post = async <T>(path: string, payload: PaymentPayload, req: PaymentRequirements): Promise<T> => {
    const res = await fetchFn(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ x402Version: X402_VERSION, paymentPayload: payload, paymentRequirements: req }),
      signal: AbortSignal.timeout(FACILITATOR_TIMEOUT_MS),
    });
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`facilitator ${path} returned ${res.status}`);
    }
  };
  return {
    async feePayer() {
      const hit = feePayerCache.get(base);
      if (hit && hit.expiresAt > now()) return hit.feePayer;
      const res = await fetchFn(`${base}/supported`, { signal: AbortSignal.timeout(FACILITATOR_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`facilitator /supported returned ${res.status}`);
      const body = (await res.json()) as { kinds?: SupportedKind[] };
      const kind = (body.kinds ?? []).find(
        (k) => k.x402Version === X402_VERSION && k.scheme === "exact" && k.network === SOLANA_MAINNET && k.extra?.feePayer,
      );
      if (!kind?.extra?.feePayer) throw new Error("facilitator does not support exact on Solana mainnet");
      feePayerCache.set(base, { feePayer: kind.extra.feePayer, expiresAt: now() + FEE_PAYER_TTL_MS });
      return kind.extra.feePayer;
    },
    verify: (payload, req) => post<VerifyResponse>("/verify", payload, req),
    settle: (payload, req) => post<SettleResponse>("/settle", payload, req),
  };
}

export const PAID_LIMIT_PER_MINUTE = 60;
export const PAID_LIMIT_PER_DAY = 1000;
export const PAID_PAYER_PER_MINUTE = 20;
export const PAID_PAYER_PER_DAY = 200;

export function signedMessage(base64Tx: string): string | null {
  let raw: string;
  try {
    raw = atob(base64Tx.replace(/\s+/g, ""));
  } catch {
    return null;
  }
  let count = 0;
  let shift = 0;
  let offset = 0;
  for (;;) {
    if (offset >= raw.length || offset > 2) return null;
    const byte = raw.charCodeAt(offset++);
    count |= (byte & 0x7f) << shift;
    shift += 7;
    if ((byte & 0x80) === 0) break;
  }
  const start = offset + 64 * count;
  if (count === 0 || start >= raw.length) return null;
  return raw.slice(start);
}

export async function claimPayment(ctx: CheckContext, payment: PaymentPayload): Promise<boolean> {
  const day = Math.floor(ctx.now() / 86_400_000);
  const tx = (payment.payload as { transaction?: unknown } | null)?.transaction;
  if (typeof tx !== "string") return false;
  const message = signedMessage(tx);
  if (message === null) return false;
  const key = `x402-payment:${await sha256Hex(message)}`;
  return (await ctx.repo.countHit(key, (day + 2) * 1440)) === 1;
}

export async function paidQuota(ctx: CheckContext, payer: string | undefined): Promise<number | null> {
  const nowMs = ctx.now();
  const window = Math.floor(nowMs / 60_000);
  const day = Math.floor(window / 1440);
  const retryAfterSec = (window + 1) * 60 - Math.floor(nowMs / 1000);
  if (!payer) return retryAfterSec;
  if ((await ctx.repo.countHit(`x402-payer:${payer}`, window)) > PAID_PAYER_PER_MINUTE) return retryAfterSec;
  if ((await ctx.repo.countHit(`x402-payer-day:${payer}:${day}`, (day + 1) * 1440)) > PAID_PAYER_PER_DAY) {
    return (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  }
  if ((await ctx.repo.countHit("x402-global", window)) > PAID_LIMIT_PER_MINUTE) return retryAfterSec;
  if ((await ctx.repo.countHit(`x402-global-day:${day}`, (day + 1) * 1440)) > PAID_LIMIT_PER_DAY) {
    return (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  }
  return null;
}

/** Runs a paid check without persisting checks or cache entries; the caller persists them only after settlement succeeds. */
export async function performPaidCheck(ctx: CheckContext, mint: string, sizeUsd: number): Promise<CheckOutcome> {
  const baseMsg = baseAssetMessage(mint);
  if (baseMsg) return { status: "error", code: "base_asset", message: baseMsg };
  const cached = await ctx.repo.getCachedResponse(`${mint}:${sizeUsd}`, ctx.now());
  if (cached) return { status: "ok", body: JSON.parse(cached) as CheckResponse, cached: true };
  const ceiling = await countPaidCheck(ctx.repo, ctx.now());
  if (ceiling !== null) return { status: "rate_limited", retryAfterSec: ceiling };
  return logCheck(ctx, mint, sizeUsd, "user", true, true);
}

export interface X402Deps {
  ctxFor: (env: Env) => CheckContext;
  fetch?: typeof fetch;
}

export function registerX402(app: Hono<{ Bindings: Env }>, deps: X402Deps): void {
  app.use(
    PAID_CHECK_PATH,
    cors({
      origin: "*",
      allowMethods: ["GET", "OPTIONS"],
      allowHeaders: ["payment-signature", "x-payment"],
      exposeHeaders: ["payment-required", "payment-response", "x-payment-response", "x-checkify-cache"],
    }),
  );

  app.get(PAID_CHECK_PATH, async (c) => {
    const mint = c.req.query("mint") ?? "";
    if (!MINT_PATTERN.test(mint)) return c.json({ error: "invalid_mint" }, 400);
    const size = parseSize(c.req.query("size"));
    if (size === null) return c.json({ error: "invalid_size" }, 400);
    const baseMsg = baseAssetMessage(mint);
    if (baseMsg) return c.json({ error: "base_asset", message: baseMsg }, 422);
    const payTo = c.env.FEE_WALLET;
    if (!payTo) return c.json({ error: "payments_unavailable" }, 503);

    const ctx = deps.ctxFor(c.env);
    const facilitator = httpFacilitator(c.env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL, deps.fetch, ctx.now);
    let feePayer: string;
    try {
      feePayer = await facilitator.feePayer();
    } catch {
      return c.json({ error: "facilitator_unavailable" }, 502);
    }
    const requirements = buildRequirements(payTo, feePayer);
    const paymentRequired = (error?: string) => {
      const body = buildPaymentRequired(c.req.url, requirements, error);
      c.header("payment-required", encodeHeader(body));
      return c.json(body, 402);
    };

    const rawHeader = c.req.header("payment-signature") ?? c.req.header("x-payment");
    if (!rawHeader) return paymentRequired();
    const payment = decodePaymentHeader(rawHeader);
    if (!payment) return paymentRequired("invalid_payment_header");
    if (payment.x402Version !== X402_VERSION) return paymentRequired("unsupported_x402_version");
    if (!matchesRequirements(payment.accepted, requirements)) return paymentRequired("payment_requirements_mismatch");

    let verified: VerifyResponse;
    try {
      verified = await facilitator.verify(payment, requirements);
    } catch {
      return c.json({ error: "facilitator_unavailable" }, 502);
    }
    if (!verified.isValid) return paymentRequired(verified.invalidReason ?? "invalid_payment");
    if (!(await claimPayment(ctx, payment))) return paymentRequired("payment_already_used");
    const limited = await paidQuota(ctx, verified.payer);
    if (limited !== null) {
      c.header("retry-after", String(limited));
      return c.json({ error: "rate_limited" }, 429);
    }

    const outcome = await performPaidCheck(ctx, mint, size);
    if (outcome.status === "not_found") return c.json({ error: "not_found" }, 404);
    if (outcome.status === "rate_limited") {
      c.header("retry-after", String(outcome.retryAfterSec));
      return c.json({ error: "rate_limited" }, 429);
    }
    if (outcome.status === "error" && outcome.code === "base_asset") {
      return c.json({ error: "base_asset", message: outcome.message }, 422);
    }
    if (outcome.status !== "ok") return c.json({ error: "upstream_error" }, 502);

    let settled: SettleResponse;
    try {
      settled = await facilitator.settle(payment, requirements);
    } catch {
      return paymentRequired("settlement_failed");
    }
    const settlementHeader = encodeHeader(settled);
    c.header("payment-response", settlementHeader);
    c.header("x-payment-response", settlementHeader);
    if (!settled.success) return paymentRequired(settled.errorReason ?? "settlement_failed");
    if (outcome.persist) await outcome.persist();

    c.header("x-checkify-cache", outcome.cached ? "hit" : "miss");
    return c.json(outcome.body);
  });
}
