import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { USDC_MINT, WSOL_MINT, SWAP_LIMIT_PER_MINUTE, deriveAta } from "../src/swap.ts";
import { BONK, memoryRepo, testEnv } from "./helpers.ts";
import type { Env } from "../src/env.ts";

const TAKER = "GsbwXfJraMomNxBcjYLcG3mxkBUiyWXAB32fGbSMQRdW";
const FEE_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const buildFixture = readFileSync(join(import.meta.dirname, "fixtures", "jupiter-build-bonk.json"), "utf8");
const NOW = Date.parse("2026-12-10T12:00:00Z");

describe("deriveAta", () => {
  it("matches the ATAs Jupiter creates for the same owner", async () => {
    expect(await deriveAta(TAKER, WSOL_MINT)).toBe("H6qVpV6vD8A2J8QPL8N8HWXKGNM6oW1R774o1AtpdHDp");
    expect(await deriveAta(TAKER, BONK)).toBe("A6423hNveCppTUQeeU5hjC9Fm1wawYFony96jGH265jr");
  });
});

interface Opts {
  feeAccountExists?: boolean;
  jupiterStatus?: number;
  buildStatus?: number;
  mintMissing?: boolean;
}

function setup(opts: Opts = {}) {
  const jupiterCalls: URL[] = [];
  const headers: Headers[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    signals.push(init?.signal);
    if (url.host === "api.jup.ag") {
      jupiterCalls.push(url);
      headers.push(new Headers(init?.headers));
      if (url.pathname.endsWith("/order")) {
        return opts.jupiterStatus ? new Response("{}", { status: opts.jupiterStatus }) : Response.json({ outAmount: "1500000000" });
      }
      return new Response(opts.buildStatus ? "{}" : buildFixture, { status: opts.buildStatus ?? 200 });
    }
    const rpc = JSON.parse(String(init?.body)) as { params: [string, { encoding: string }] };
    if (rpc.params[1].encoding === "jsonParsed") {
      const value = opts.mintMissing ? null : { owner: "x", data: { parsed: { type: "mint", info: { decimals: 5 } } } };
      return Response.json({ result: { value } });
    }
    return Response.json({ result: { value: opts.feeAccountExists ? { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: ["", "base64"] } : null } });
  }) as typeof fetch;
  const repo = memoryRepo();
  const app = createApp({ repo: () => repo, now: () => NOW, fetch: fakeFetch });
  const post = (body: unknown, env: Partial<Env> = {}, ip = "1.1.1.1") =>
    app.request(
      "/swap/build",
      { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: typeof body === "string" ? body : JSON.stringify(body) },
      { ...testEnv, ...env },
    );
  const valid = { mint: BONK, sizeUsd: 500, userPublicKey: TAKER };
  return { post, valid, jupiterCalls, headers, repo, signals };
}

describe("POST /swap/build validation", () => {
  it("rejects bad bodies, mints, keys and sizes before any upstream call", async () => {
    const { post, valid, jupiterCalls } = setup();
    expect((await post("not json")).status).toBe(400);
    const cases: [object, string][] = [
      [{ ...valid, mint: "nope" }, "invalid_mint"],
      [{ ...valid, mint: WSOL_MINT }, "invalid_mint"],
      [{ ...valid, userPublicKey: "nope" }, "invalid_user"],
      [{ ...valid, userPublicKey: undefined }, "invalid_user"],
      [{ ...valid, sizeUsd: 9.99 }, "invalid_size"],
      [{ ...valid, sizeUsd: 100001 }, "invalid_size"],
      [{ ...valid, sizeUsd: "500" }, "invalid_size"],
      [{ ...valid, mint: USDC_MINT }, "invalid_mint"],
      [{ ...valid, side: "short" }, "invalid_side"],
      [{ side: "sell", mint: BONK, userPublicKey: TAKER }, "invalid_amount"],
      [{ side: "sell", mint: BONK, userPublicKey: TAKER, amount: "0" }, "invalid_amount"],
      [{ side: "sell", mint: BONK, userPublicKey: TAKER, amount: 1000 }, "invalid_amount"],
      [{ side: "sell", mint: BONK, userPublicKey: TAKER, amount: "1.5" }, "invalid_amount"],
      [{ side: "sell", mint: BONK, userPublicKey: TAKER, amount: "18446744073709551616" }, "invalid_amount"],
    ];
    for (const [body, error] of cases) {
      const res = await post(body);
      expect(res.status, error).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(error);
    }
    expect(jupiterCalls).toHaveLength(0);
  });

  it("rejects an address that is not a token mint", async () => {
    const { post, valid } = setup({ mintMissing: true });
    const res = await post(valid);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_mint");
  });
});

describe("POST /swap/build", () => {
  it("builds with no fee when FEE_WALLET is unset", async () => {
    const { post, valid, jupiterCalls, repo } = setup();
    const res = await post(valid);
    expect(res.status).toBe(200);
    expect(repo.counters.get("swaps_built")).toBe(1);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const body = (await res.json()) as { transaction: string; expiresAt: string; quote: Record<string, unknown> };
    const bytes = Uint8Array.from(atob(body.transaction), (c) => c.charCodeAt(0));
    expect(bytes[0]).toBe(1);
    expect(bytes[65]).toBe(0x80);
    expect(body.expiresAt).toBe(new Date(NOW + 45_000).toISOString());
    expect(body.quote).toMatchObject({
      inputMint: WSOL_MINT, outputMint: BONK, inAmount: "100000000", outAmount: "324833344972",
      minOutAmount: "323209178248", outDecimals: 5, slippageBps: 50, feeBps: 0, feeReason: "fee_wallet_not_configured",
    });
    expect(body.quote.routeLabels).toEqual(["Whirlpool"]);
    const build = jupiterCalls.find((u) => u.pathname.endsWith("/build"))!;
    expect(build.searchParams.get("inputMint")).toBe(WSOL_MINT);
    expect(build.searchParams.get("amount")).toBe("1500000000");
    expect(build.searchParams.get("taker")).toBe(TAKER);
    expect(build.searchParams.has("platformFeeBps")).toBe(false);
    expect(build.searchParams.has("feeAccount")).toBe(false);
  });

  it("adds a 30 bps fee when the fee wSOL ATA exists, ignoring client overrides", async () => {
    const { post, valid, jupiterCalls } = setup({ feeAccountExists: true });
    const res = await post({ ...valid, feeAccount: TAKER, platformFeeBps: 500, inputMint: BONK }, { FEE_WALLET });
    const body = (await res.json()) as { quote: { feeBps: number; feeReason: string | null } };
    expect(body.quote).toMatchObject({ feeBps: 30, feeReason: null });
    const build = jupiterCalls.find((u) => u.pathname.endsWith("/build"))!;
    expect(build.searchParams.get("platformFeeBps")).toBe("30");
    expect(build.searchParams.get("feeAccount")).toBe(await deriveAta(FEE_WALLET, WSOL_MINT));
    expect(build.searchParams.get("inputMint")).toBe(WSOL_MINT);
  });

  it("builds without a fee when the fee ATA is missing", async () => {
    const { post, valid, jupiterCalls } = setup({ feeAccountExists: false });
    const body = (await (await post(valid, { FEE_WALLET })).json()) as { quote: { feeBps: number; feeReason: string } };
    expect(body.quote).toMatchObject({ feeBps: 0, feeReason: "fee_account_missing" });
    expect(jupiterCalls.find((u) => u.pathname.endsWith("/build"))!.searchParams.has("feeAccount")).toBe(false);
  });

  it("sends the Jupiter key only when configured", async () => {
    const keyless = setup();
    await keyless.post(keyless.valid);
    expect(keyless.headers.every((h) => !h.has("x-api-key"))).toBe(true);
    const keyed = setup();
    await keyed.post(keyed.valid, { JUPITER_API_KEY: "k" });
    expect(keyed.headers.every((h) => h.get("x-api-key") === "k")).toBe(true);
  });

  it("puts a timeout on every Jupiter and RPC call", async () => {
    const { post, valid, signals } = setup({ feeAccountExists: true });
    expect((await post(valid, { FEE_WALLET })).status).toBe(200);
    expect(signals.length).toBeGreaterThanOrEqual(4);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("maps upstream failures", async () => {
    expect((await (async () => { const s = setup({ buildStatus: 400 }); return s.post(s.valid); })()).status).toBe(422);
    expect((await (async () => { const s = setup({ buildStatus: 500 }); return s.post(s.valid); })()).status).toBe(502);
    expect((await (async () => { const s = setup({ buildStatus: 429 }); return s.post(s.valid); })()).status).toBe(503);
    expect((await (async () => { const s = setup({ jupiterStatus: 500 }); return s.post(s.valid); })()).status).toBe(502);
  });

  it("rate limits per client in a separate bucket", async () => {
    const { post, valid } = setup();
    for (let i = 0; i < SWAP_LIMIT_PER_MINUTE; i++) expect((await post(valid)).status).toBe(200);
    const limited = await post(valid);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post(valid, {}, "2.2.2.2")).status).toBe(200);
  });
});

describe("POST /swap/build sell side", () => {
  const sell = { side: "sell", mint: BONK, userPublicKey: TAKER, amount: "324833344972" };

  it("sells the exact raw amount to USDC with no SOL pricing call", async () => {
    const { post, jupiterCalls, repo } = setup();
    const res = await post(sell);
    expect(res.status).toBe(200);
    expect(repo.counters.get("swaps_built")).toBe(1);
    expect(jupiterCalls.some((u) => u.pathname.endsWith("/order"))).toBe(false);
    const build = jupiterCalls.find((u) => u.pathname.endsWith("/build"))!;
    expect(build.searchParams.get("inputMint")).toBe(BONK);
    expect(build.searchParams.get("outputMint")).toBe(USDC_MINT);
    expect(build.searchParams.get("amount")).toBe("324833344972");
    expect(build.searchParams.get("taker")).toBe(TAKER);
    const body = (await res.json()) as { quote: Record<string, unknown> };
    expect(body.quote).toMatchObject({ side: "sell", inputMint: BONK, outputMint: USDC_MINT, inDecimals: 5, outDecimals: 6 });
  });

  it("takes the 30 bps fee into the fee wallet USDC account", async () => {
    const { post, jupiterCalls } = setup({ feeAccountExists: true });
    const body = (await (await post(sell, { FEE_WALLET })).json()) as { quote: { feeBps: number } };
    expect(body.quote.feeBps).toBe(30);
    const build = jupiterCalls.find((u) => u.pathname.endsWith("/build"))!;
    expect(build.searchParams.get("feeAccount")).toBe(await deriveAta(FEE_WALLET, USDC_MINT));
  });

  it("maps a missing route to 422", async () => {
    const { post } = setup({ buildStatus: 400 });
    expect((await post(sell)).status).toBe(422);
  });
});
