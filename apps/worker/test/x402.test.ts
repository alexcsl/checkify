import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { Env } from "../src/env.ts";
import { GLOBAL_HARD_LIMIT_PER_DAY, GLOBAL_LIMIT_PER_DAY } from "../src/check.ts";
import { USDC_MINT } from "../src/swap.ts";
import {
  buildRequirements, decodePaymentHeader, encodeHeader, PAID_PAYER_PER_MINUTE, PRICE_BASE_UNITS, SOLANA_MAINNET, X402_VERSION,
} from "../src/x402.ts";
import type { PaymentPayload, PaymentRequired, SettleResponse, VerifyResponse } from "../src/x402.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const FEE_WALLET = "3HbFQLDhsQDBXVw6ZuwMvTM9cDkmcj5zLkKFBjSNHrbs";
const FEE_PAYER = "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww";
let facilitatorSeq = 0;

interface FakeOptions {
  verify?: VerifyResponse | "throw";
  settle?: SettleResponse | "throw";
  supportedStatus?: number;
  withRoundTrips?: boolean;
}

function setup(opts: FakeOptions = {}) {
  const facilitatorUrl = `https://facilitator${++facilitatorSeq}.test`;
  const env = { ...testEnv, FEE_WALLET, X402_FACILITATOR_URL: facilitatorUrl } as Env;
  const repo = memoryRepo();
  const calls: { path: string; body: unknown }[] = [];
  let snapshotCalls = 0;
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path === "/supported") {
      return Response.json(
        { kinds: [{ x402Version: 2, scheme: "exact", network: SOLANA_MAINNET, extra: { feePayer: FEE_PAYER } }] },
        { status: opts.supportedStatus ?? 200 },
      );
    }
    if (path === "/verify") {
      if (opts.verify === "throw") throw new Error("network down");
      return Response.json(opts.verify ?? { isValid: true, payer: "Payer111" });
    }
    if (path === "/settle") {
      if (opts.settle === "throw") throw new Error("network down");
      return Response.json(opts.settle ?? { success: true, transaction: "5igSig", network: SOLANA_MAINNET, payer: "Payer111" });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const app = createApp({
    repo: () => repo,
    now: () => NOW,
    fetch: fakeFetch,
    fetchSnapshot: async () => {
      snapshotCalls++;
      return recorded(BONK).snapshot;
    },
    ...(opts.withRoundTrips
      ? {
          fetchRoundTrips: async () => ({ roundTrips: recorded(BONK).snapshot.roundTrips, ammKeys: [] }),
        }
      : {}),
  });
  const get = (path: string, headers: Record<string, string> = {}, e: Env = env) =>
    app.request(path, { headers: { "cf-connecting-ip": "1.1.1.1", ...headers } }, e);
  return { app, repo, calls, get, env, snapshotCalls: () => snapshotCalls };
}

function paymentFor(over: Partial<PaymentPayload> = {}): PaymentPayload {
  return {
    x402Version: X402_VERSION,
    accepted: { ...buildRequirements(FEE_WALLET, FEE_PAYER) },
    payload: { transaction: fakeTx("default") },
    ...over,
  };
}

function fakeTx(message: string, sigByte = 7): string {
  return btoa(String.fromCharCode(1) + String.fromCharCode(sigByte).repeat(64) + message);
}

const decode = (header: string | null) => JSON.parse(atob(header ?? ""));
const path = `/x402/check?mint=${BONK}&size=500`;

describe("x402 header parsing", () => {
  it("round-trips a payment payload through base64 JSON", () => {
    const p = paymentFor();
    expect(decodePaymentHeader(encodeHeader(p))).toEqual(p);
  });

  it("rejects malformed headers", () => {
    expect(decodePaymentHeader(undefined)).toBeNull();
    expect(decodePaymentHeader("")).toBeNull();
    expect(decodePaymentHeader("%%%not-base64")).toBeNull();
    expect(decodePaymentHeader(btoa("not json"))).toBeNull();
    expect(decodePaymentHeader(encodeHeader({ x402Version: 2, accepted: {} }))).toBeNull();
    expect(decodePaymentHeader(encodeHeader({ x402Version: 2, accepted: {}, payload: { transaction: "" } }))).toBeNull();
    expect(decodePaymentHeader(encodeHeader({ accepted: {}, payload: { transaction: "x" } }))).toBeNull();
  });
});

describe("GET /x402/check without payment", () => {
  it("returns 402 with Solana USDC payment requirements in body and header", async () => {
    const { get, snapshotCalls } = setup();
    const res = await get(path);
    expect(res.status).toBe(402);
    const body = (await res.json()) as PaymentRequired;
    expect(body).toEqual({
      x402Version: 2,
      resource: {
        url: `http://localhost${path}`,
        description: expect.stringContaining("Checkify"),
        mimeType: "application/json",
      },
      accepts: [
        {
          scheme: "exact",
          network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
          amount: "10000",
          asset: USDC_MINT,
          payTo: FEE_WALLET,
          maxTimeoutSeconds: 60,
          extra: { feePayer: FEE_PAYER },
        },
      ],
    });
    expect(decode(res.headers.get("payment-required"))).toEqual(body);
    expect(res.headers.get("access-control-expose-headers")).toContain("payment-required");
    expect(snapshotCalls()).toBe(0);
  });

  it("validates input before asking for payment", async () => {
    const { get } = setup();
    expect((await get("/x402/check?mint=bad")).status).toBe(400);
    expect((await get(`/x402/check?mint=${BONK}&size=1`)).status).toBe(400);
  });

  it("returns 422 base_asset for USDC and USDT before asking for payment or calling upstream", async () => {
    const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
    const { get, calls, snapshotCalls, repo } = setup();
    for (const [mint, symbol] of [[USDC_MINT, "USDC"], [USDT, "USDT"]] as const) {
      const res = await get(`/x402/check?mint=${mint}&size=500`);
      expect(res.status, symbol).toBe(422);
      expect(await res.json()).toEqual({
        error: "base_asset",
        message: `${symbol} is what Checkify prices exits in, so there is no exit to test. Check the token you want to buy instead.`,
      });
    }
    expect(calls).toHaveLength(0);
    expect(snapshotCalls()).toBe(0);
    expect(repo.checks).toHaveLength(0);
  });

  it("returns 503 when no fee wallet is configured", async () => {
    const { get, env } = setup();
    const res = await get(path, {}, { ...env, FEE_WALLET: undefined } as Env);
    expect(res.status).toBe(503);
  });

  it("returns 502 when the facilitator cannot be reached", async () => {
    const { get } = setup({ supportedStatus: 500 });
    expect((await get(path)).status).toBe(502);
  });

  it("keeps the free /check route unchanged", async () => {
    const { get } = setup();
    expect((await get(`/check?mint=${BONK}`)).status).toBe(200);
  });
});

describe("GET /x402/check with payment", () => {
  it("rejects an undecodable header without calling the facilitator", async () => {
    const { get, calls } = setup();
    const res = await get(path, { "payment-signature": "garbage!!" });
    expect(res.status).toBe(402);
    expect(((await res.json()) as PaymentRequired).error).toBe("invalid_payment_header");
    expect(calls.map((c) => c.path)).toEqual(["/supported"]);
  });

  it("rejects a payment for a different amount or recipient", async () => {
    const { get, calls } = setup();
    const accepted = { ...buildRequirements(FEE_WALLET, FEE_PAYER), amount: "1" };
    const res = await get(path, { "payment-signature": encodeHeader(paymentFor({ accepted })) });
    expect(res.status).toBe(402);
    expect(((await res.json()) as PaymentRequired).error).toBe("payment_requirements_mismatch");
    expect(calls.some((c) => c.path === "/verify")).toBe(false);
  });

  it("returns 402 with the facilitator reason when verify fails and runs no check", async () => {
    const { get, calls, snapshotCalls, repo } = setup({ verify: { isValid: false, invalidReason: "insufficient_funds" } });
    const res = await get(path, { "payment-signature": encodeHeader(paymentFor()) });
    expect(res.status).toBe(402);
    expect(((await res.json()) as PaymentRequired).error).toBe("insufficient_funds");
    expect(snapshotCalls()).toBe(0);
    expect(repo.checks).toHaveLength(0);
    expect(calls.some((c) => c.path === "/settle")).toBe(false);
  });

  it("does not return the result when settle fails", async () => {
    const { get } = setup({
      settle: { success: false, transaction: "", network: SOLANA_MAINNET, errorReason: "transaction_failed" },
    });
    const res = await get(path, { "payment-signature": encodeHeader(paymentFor()) });
    expect(res.status).toBe(402);
    const text = await res.text();
    expect(JSON.parse(text).error).toBe("transaction_failed");
    expect(text).not.toContain("verdict");
    expect(decode(res.headers.get("payment-response")).success).toBe(false);
  });

  it("does not claim the payment when verify throws, so the same payment can be retried", async () => {
    const opts: FakeOptions = { verify: "throw" };
    const { get, snapshotCalls } = setup(opts);
    const header = encodeHeader(paymentFor());
    expect((await get(path, { "payment-signature": header })).status).toBe(502);
    expect(snapshotCalls()).toBe(0);
    opts.verify = undefined;
    expect((await get(path, { "payment-signature": header })).status).toBe(200);
  });

  it("persists checks row and all cache entries only after settlement succeeds", async () => {
    const failed = setup({
      withRoundTrips: true,
      settle: { success: false, transaction: "", network: SOLANA_MAINNET, errorReason: "transaction_failed" },
    });
    expect((await failed.get(path, { "payment-signature": encodeHeader(paymentFor()) })).status).toBe(402);
    expect(failed.repo.checks).toHaveLength(0);
    expect(failed.repo.cache.size).toBe(0);

    const thrown = setup({ withRoundTrips: true, settle: "throw" });
    expect((await thrown.get(path, { "payment-signature": encodeHeader(paymentFor()) })).status).toBe(402);
    expect(thrown.repo.checks).toHaveLength(0);
    expect(thrown.repo.cache.size).toBe(0);

    const ok = setup({ withRoundTrips: true });
    expect((await ok.get(path, { "payment-signature": encodeHeader(paymentFor()) })).status).toBe(200);
    expect(ok.repo.checks).toHaveLength(1);
    expect(ok.repo.cache.has(`trips:${BONK}:500`)).toBe(true);
    expect(ok.repo.cache.has(`market:${BONK}`)).toBe(true);
    expect(ok.repo.cache.has(`${BONK}:500`)).toBe(true);
  });

  it("counts paid checks against the global daily budget and blocks only at the hard ceiling", async () => {
    const day = Math.floor(NOW / 86_400_000);
    const key = `global-day:${day}:${(day + 1) * 1440}`;
    const overFree = setup();
    overFree.repo.hits.set(key, GLOBAL_LIMIT_PER_DAY + 10);
    expect((await overFree.get(path, { "payment-signature": encodeHeader(paymentFor()) })).status).toBe(200);
    expect(overFree.repo.hits.get(key)).toBe(GLOBAL_LIMIT_PER_DAY + 11);
    const atCeiling = setup();
    atCeiling.repo.hits.set(key, GLOBAL_HARD_LIMIT_PER_DAY);
    const res = await atCeiling.get(path, { "payment-signature": encodeHeader(paymentFor()) });
    expect(res.status).toBe(429);
    expect(atCeiling.calls.some((c) => c.path === "/settle")).toBe(false);
  });

  it("does not return the result when settle throws", async () => {
    const { get } = setup({ settle: "throw" });
    const res = await get(path, { "payment-signature": encodeHeader(paymentFor()) });
    expect(res.status).toBe(402);
    const text = await res.text();
    expect(JSON.parse(text).error).toBe("settlement_failed");
    expect(text).not.toContain("verdict");
  });

  it("verifies, checks, settles and returns the result with the settlement header", async () => {
    const { get, calls } = setup();
    const payment = paymentFor();
    const res = await get(path, { "payment-signature": encodeHeader(payment) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { verdict: string; mint: string };
    expect(body.mint).toBe(BONK);
    expect(body.verdict).toBeTruthy();
    const settlement = decode(res.headers.get("payment-response"));
    expect(settlement).toEqual({ success: true, transaction: "5igSig", network: SOLANA_MAINNET, payer: "Payer111" });
    expect(res.headers.get("x-payment-response")).toBe(res.headers.get("payment-response"));
    expect(calls.map((c) => c.path)).toEqual(["/supported", "/verify", "/settle"]);
    const verifyBody = calls[1]!.body as { x402Version: number; paymentPayload: unknown; paymentRequirements: { amount: string } };
    expect(verifyBody.x402Version).toBe(2);
    expect(verifyBody.paymentPayload).toEqual(payment);
    expect(verifyBody.paymentRequirements.amount).toBe(PRICE_BASE_UNITS);
  });

  it("accepts the v1 X-PAYMENT header name and skips the per-IP limit", async () => {
    const { get } = setup();
    for (let i = 0; i < 15; i++) {
      const header = encodeHeader(paymentFor({ payload: { transaction: fakeTx(`tx-${i}`) } }));
      const res = await get(`/x402/check?mint=${BONK}&size=${100 + i}`, { "x-payment": header });
      expect(res.status).toBe(200);
    }
  });

  it("rejects a reused payment after verify, without settling or checking again", async () => {
    const { get, calls, snapshotCalls } = setup();
    const header = encodeHeader(paymentFor({ payload: { transaction: fakeTx("same-tx") } }));
    expect((await get(path, { "payment-signature": header })).status).toBe(200);
    const before = calls.length;
    const replay = await get(`/x402/check?mint=${BONK}&size=600`, { "payment-signature": header });
    expect(replay.status).toBe(402);
    expect(((await replay.json()) as PaymentRequired).error).toBe("payment_already_used");
    expect(calls.slice(before).map((c) => c.path)).toEqual(["/verify"]);
    expect(snapshotCalls()).toBe(1);
    const padded = encodeHeader(paymentFor({ payload: { transaction: ` ${fakeTx("same-tx")}\n`, note: "x" } as PaymentPayload["payload"] }));
    const replay2 = await get(`/x402/check?mint=${BONK}&size=700`, { "payment-signature": padded });
    expect(((await replay2.json()) as PaymentRequired).error).toBe("payment_already_used");
    const resigned = encodeHeader(paymentFor({ payload: { transaction: fakeTx("same-tx", 9) } }));
    const replay3 = await get(`/x402/check?mint=${BONK}&size=800`, { "payment-signature": resigned });
    expect(((await replay3.json()) as PaymentRequired).error).toBe("payment_already_used");
    expect(snapshotCalls()).toBe(1);
  });

  it("rejects a payload without a decodable transaction", async () => {
    const { get, snapshotCalls } = setup();
    const res = await get(path, { "payment-signature": encodeHeader(paymentFor({ payload: { transaction: "%%%" } })) });
    expect(res.status).toBe(402);
    expect(snapshotCalls()).toBe(0);
  });

  it("caps paid checks per payer per minute without running the check", async () => {
    const { get, snapshotCalls } = setup();
    for (let i = 0; i < PAID_PAYER_PER_MINUTE; i++) {
      const res = await get(`/x402/check?mint=${BONK}&size=${100 + i}`, { "payment-signature": encodeHeader(paymentFor({ payload: { transaction: fakeTx(`p-${i}`) } })) });
      expect(res.status).toBe(200);
    }
    const over = await get(`/x402/check?mint=${BONK}&size=999`, { "payment-signature": encodeHeader(paymentFor({ payload: { transaction: fakeTx("p-over") } })) });
    expect(over.status).toBe(429);
    expect(snapshotCalls()).toBe(PAID_PAYER_PER_MINUTE);
  });
});
