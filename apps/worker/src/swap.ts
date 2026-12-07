import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, isAddress } from "@solana/addresses";
import type { Address } from "@solana/addresses";
import { AccountRole } from "@solana/instructions";
import type { Instruction } from "@solana/instructions";
import {
  appendTransactionMessageInstructions,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/transaction-messages";
import { compileTransaction, getBase64EncodedWireTransaction } from "@solana/transactions";
import { buyable, MAX_SIZE_USD, MIN_SIZE_USD, performCheck, rateLimitKey, sha256Hex } from "./check.ts";
import type { CheckContext } from "./check.ts";
import type { Env } from "./env.ts";
import type { Repo } from "./repo.ts";

type Blockhash = Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0]["blockhash"];

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const JUPITER_BASE = "https://api.jup.ag/swap/v2";
export const PLATFORM_FEE_BPS = 30;
export const SLIPPAGE_BPS = 50;
export const QUOTE_TTL_SEC = 45;
export const SWAP_LIMIT_PER_MINUTE = 5;
export const SWAP_LIMIT_PER_DAY = 40;
export const SWAP_GLOBAL_PER_MINUTE = 20;
export const FETCH_TIMEOUT_MS = 8_000;
export const BUY_VERDICT_WINDOW_MS = 60_000;
export const NOT_BUYABLE_MESSAGE = "Checkify only builds buys when the exit was measured and the market holds or is caution.";
const RATE_WINDOW_SEC = 60;
const WINDOWS_PER_DAY = 1440;

export async function deriveAta(owner: string, mint: string, tokenProgram: string = TOKEN_PROGRAM): Promise<Address> {
  const enc = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({
    programAddress: address(ATA_PROGRAM),
    seeds: [enc.encode(address(owner)), enc.encode(address(tokenProgram)), enc.encode(address(mint))],
  });
  return ata;
}

export interface SwapContext {
  env: Pick<Env, "JUPITER_API_KEY" | "SOLANA_RPC_URL" | "FEE_WALLET">;
  repo: Repo;
  now: () => number;
  fetch?: typeof fetch;
  check?: CheckContext;
}

export type SwapSide = "buy" | "sell";

export interface SwapQuote {
  side: SwapSide;
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  minOutAmount: string;
  inDecimals: number;
  outDecimals: number;
  sizeUsd: number;
  priceImpactPct: number;
  routeLabels: string[];
  slippageBps: number;
  feeBps: number;
  feeReason: string | null;
}

export interface SwapBuild {
  transaction: string;
  expiresAt: string;
  lastValidBlockHeight: number;
  quote: SwapQuote;
}

export type SwapOutcome =
  | { status: "ok"; body: SwapBuild }
  | { status: "invalid"; error: SwapInputError }
  | { status: "not_buyable" }
  | { status: "rate_limited"; retryAfterSec: number }
  | { status: "no_route" }
  | { status: "error"; busy: boolean };

interface ApiInstruction {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
}

interface BuildResponse {
  inputMint?: string;
  outputMint?: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  slippageBps: number;
  priceImpactPct?: string | number;
  routePlan: { swapInfo: { label?: string } }[];
  computeBudgetInstructions?: ApiInstruction[];
  setupInstructions?: ApiInstruction[];
  swapInstruction: ApiInstruction;
  cleanupInstruction?: ApiInstruction | null;
  otherInstructions?: ApiInstruction[];
  addressesByLookupTableAddress?: Record<string, string[]> | null;
  blockhashWithMetadata: { blockhash: number[]; lastValidBlockHeight: number };
}

class Upstream extends Error {
  constructor(readonly status: number, readonly source: string) {
    super(`${source} ${status}`);
  }
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toInstruction(ix: ApiInstruction): Instruction {
  return {
    programAddress: address(ix.programId),
    accounts: ix.accounts.map((a) => ({
      address: address(a.pubkey),
      role: a.isSigner ? (a.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER) : a.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
    })),
    data: fromBase64(ix.data),
  };
}

export function buildTransactionBase64(res: BuildResponse, payer: string): string {
  const ordered = [
    ...(res.computeBudgetInstructions ?? []),
    ...(res.setupInstructions ?? []),
    res.swapInstruction,
    ...(res.cleanupInstruction ? [res.cleanupInstruction] : []),
    ...(res.otherInstructions ?? []),
  ].map(toInstruction);
  const tables: Record<Address, Address[]> = {};
  for (const [table, addrs] of Object.entries(res.addressesByLookupTableAddress ?? {})) tables[address(table)] = addrs.map((a) => address(a));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash(
    {
      blockhash: getAddressDecoder().decode(Uint8Array.from(res.blockhashWithMetadata.blockhash)) as unknown as Blockhash,
      lastValidBlockHeight: BigInt(res.blockhashWithMetadata.lastValidBlockHeight),
    },
    setTransactionMessageFeePayer(address(payer), createTransactionMessage({ version: 0 })),
  );
  const message = compressTransactionMessageUsingAddressLookupTables(
    appendTransactionMessageInstructions(ordered, withLifetime),
    tables,
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

export type SwapInputError = "invalid_mint" | "invalid_size" | "invalid_user" | "invalid_amount" | "invalid_side";

export type SwapInput =
  | { ok: true; side: "buy"; mint: string; sizeUsd: number; user: string }
  | { ok: true; side: "sell"; mint: string; amount: bigint; user: string };

const MAX_RAW_AMOUNT = 2n ** 64n - 1n;

export function validateSwapInput(body: unknown): SwapInput | { ok: false; error: SwapInputError } {
  const b = (body ?? {}) as Record<string, unknown>;
  const mint = b.mint;
  const user = b.userPublicKey;
  const side = b.side ?? "buy";
  if (side !== "buy" && side !== "sell") return { ok: false, error: "invalid_side" };
  if (typeof mint !== "string" || !isAddress(mint) || mint === WSOL_MINT || mint === USDC_MINT) return { ok: false, error: "invalid_mint" };
  if (typeof user !== "string" || !isAddress(user)) return { ok: false, error: "invalid_user" };
  if (side === "sell") {
    const amount = b.amount;
    if (typeof amount !== "string" || !/^[1-9]\d{0,19}$/.test(amount) || BigInt(amount) > MAX_RAW_AMOUNT) {
      return { ok: false, error: "invalid_amount" };
    }
    return { ok: true, side, mint, amount: BigInt(amount), user };
  }
  const size = b.sizeUsd;
  if (typeof size !== "number" || !Number.isFinite(size) || size < MIN_SIZE_USD || size > MAX_SIZE_USD) {
    return { ok: false, error: "invalid_size" };
  }
  return { ok: true, side, mint, sizeUsd: size, user };
}

async function rateLimit(ctx: SwapContext, ip: string, clientId?: string, ipScale = 1): Promise<number | null> {
  const nowMs = ctx.now();
  const window = Math.floor(nowMs / 1000 / RATE_WINDOW_SEC);
  const retryAfterSec = (window + 1) * RATE_WINDOW_SEC - Math.floor(nowMs / 1000);
  const day = Math.floor(window / WINDOWS_PER_DAY);
  const untilTomorrow = (day + 1) * 86_400 - Math.floor(nowMs / 1000);
  const ids = [{ id: rateLimitKey(ip), scale: ipScale }, ...(clientId ? [{ id: clientId, scale: 1 }] : [])];
  for (const { id, scale } of ids) {
    const client = `swap:${await sha256Hex(id)}`;
    if ((await ctx.repo.countHit(client, window)) > SWAP_LIMIT_PER_MINUTE * scale) return retryAfterSec;
    if ((await ctx.repo.countHit(`${client}:day:${day}`, (day + 1) * WINDOWS_PER_DAY)) > SWAP_LIMIT_PER_DAY * scale) return untilTomorrow;
  }
  if ((await ctx.repo.countHit("swap-global", window)) > SWAP_GLOBAL_PER_MINUTE) return retryAfterSec;
  return null;
}

async function jupiter<T>(ctx: SwapContext, path: string, params: Record<string, string>): Promise<T> {
  const f = ctx.fetch ?? fetch;
  const headers: Record<string, string> = { accept: "application/json" };
  if (ctx.env.JUPITER_API_KEY) headers["x-api-key"] = ctx.env.JUPITER_API_KEY;
  const res = await f(`${JUPITER_BASE}${path}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Upstream(res.status, `jupiter${path}`);
  return (await res.json()) as T;
}

async function rpc<T>(ctx: SwapContext, method: string, params: unknown[]): Promise<T> {
  const f = ctx.fetch ?? fetch;
  const res = await f(ctx.env.SOLANA_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Upstream(res.status, `rpc:${method}`);
  const json = (await res.json()) as { result?: T; error?: unknown };
  if (json.error !== undefined) throw new Upstream(502, `rpc:${method}`);
  return json.result as T;
}

interface AccountInfo {
  value: { owner: string; data: unknown } | null;
}

async function mintDecimals(ctx: SwapContext, mint: string): Promise<number | null> {
  const info = await rpc<{ value: { owner: string; data: { parsed?: { type?: string; info?: { decimals?: number } } } } | null }>(
    ctx,
    "getAccountInfo",
    [mint, { encoding: "jsonParsed", commitment: "confirmed" }],
  );
  const parsed = info.value?.data?.parsed;
  return parsed?.type === "mint" && typeof parsed.info?.decimals === "number" ? parsed.info.decimals : null;
}

async function resolveFee(ctx: SwapContext, feeMint: string): Promise<{ feeAccount: string | null; reason: string | null }> {
  const wallet = ctx.env.FEE_WALLET;
  if (!wallet) return { feeAccount: null, reason: "fee_wallet_not_configured" };
  if (!isAddress(wallet)) return { feeAccount: null, reason: "fee_wallet_invalid" };
  const ata = await deriveAta(wallet, feeMint);
  let info: AccountInfo;
  try {
    info = await rpc<AccountInfo>(ctx, "getAccountInfo", [ata, { encoding: "base64", dataSlice: { offset: 0, length: 0 }, commitment: "confirmed" }]);
  } catch {
    return { feeAccount: null, reason: "fee_account_check_failed" };
  }
  if (!info.value || info.value.owner !== TOKEN_PROGRAM) return { feeAccount: null, reason: "fee_account_missing" };
  return { feeAccount: ata, reason: null };
}

/** `clientId` adds a limit on another identity, such as a Blink wallet account; `ipScale` loosens the IP limit for shared proxies. */
export async function buildSwap(ctx: SwapContext, body: unknown, ip: string, clientId?: string, ipScale = 1): Promise<SwapOutcome> {
  const input = validateSwapInput(body);
  if (!input.ok) return { status: "invalid", error: input.error };
  const limited = await rateLimit(ctx, ip, clientId, ipScale);
  if (limited !== null) return { status: "rate_limited", retryAfterSec: limited };

  if (input.side === "buy") {
    const since = new Date(ctx.now() - BUY_VERDICT_WINDOW_MS).toISOString();
    const recent = (await ctx.repo.latestVerdicts([input.mint], since))[0];
    if (!(recent && recent.sizeUsd >= input.sizeUsd && buyable(recent))) {
      if (!ctx.check) return { status: "not_buyable" };
      const check = await performCheck(
        ctx.check,
        input.mint,
        input.sizeUsd,
        ip,
        clientId || ipScale !== 1 ? { client: clientId, ipScale } : {},
      );
      if (check.status === "rate_limited") return { status: "rate_limited", retryAfterSec: check.retryAfterSec };
      if (check.status === "not_found") return { status: "no_route" };
      if (check.status === "error") {
        if (check.code === "base_asset") return { status: "not_buyable" };
        return { status: "error", busy: false };
      }
      if (!buyable(check.body)) return { status: "not_buyable" };
    }
  }

  try {
    let params: Record<string, string>;
    let inDecimals: number;
    let outDecimals: number;
    let fee: { feeAccount: string | null; reason: string | null };
    if (input.side === "buy") {
      const [priced, decimals, buyFee] = await Promise.all([
        jupiter<{ outAmount: string }>(ctx, "/order", {
          inputMint: USDC_MINT,
          outputMint: WSOL_MINT,
          amount: String(Math.round(input.sizeUsd * 1_000_000)),
        }),
        mintDecimals(ctx, input.mint),
        resolveFee(ctx, WSOL_MINT),
      ]);
      if (decimals === null) return { status: "invalid", error: "invalid_mint" };
      const lamports = BigInt(priced.outAmount);
      if (lamports <= 0n) return { status: "error", busy: false };
      params = { inputMint: WSOL_MINT, outputMint: input.mint, amount: lamports.toString() };
      inDecimals = 9;
      outDecimals = decimals;
      fee = buyFee;
    } else {
      const [decimals, sellFee] = await Promise.all([mintDecimals(ctx, input.mint), resolveFee(ctx, USDC_MINT)]);
      if (decimals === null) return { status: "invalid", error: "invalid_mint" };
      params = { inputMint: input.mint, outputMint: USDC_MINT, amount: input.amount.toString() };
      inDecimals = decimals;
      outDecimals = 6;
      fee = sellFee;
    }
    params.taker = input.user;
    params.slippageBps = String(SLIPPAGE_BPS);
    if (fee.feeAccount) {
      params.platformFeeBps = String(PLATFORM_FEE_BPS);
      params.feeAccount = fee.feeAccount;
    }
    const built = await jupiter<BuildResponse>(ctx, "/build", params);
    if (built.inputMint != null && built.inputMint !== params.inputMint) return { status: "error", busy: false };
    if (built.outputMint != null && built.outputMint !== params.outputMint) return { status: "error", busy: false };
    if (
      typeof built.otherAmountThreshold !== "string" ||
      !/^\d+$/.test(built.otherAmountThreshold) ||
      BigInt(built.otherAmountThreshold) <= 0n
    ) {
      return { status: "error", busy: false };
    }
    const transaction = buildTransactionBase64(built, input.user);
    const nowMs = ctx.now();
    await ctx.repo.bumpCounter("swaps_built").catch(() => {});
    const sizeUsd = input.side === "buy" ? input.sizeUsd : Math.round(Number(built.outAmount) / 10_000) / 100;
    const rawImpact = Math.abs(Number(built.priceImpactPct ?? 0));
    const priceImpactPct = Number.isFinite(rawImpact) ? rawImpact * 100 : 0;
    return {
      status: "ok",
      body: {
        transaction,
        expiresAt: new Date(nowMs + QUOTE_TTL_SEC * 1000).toISOString(),
        lastValidBlockHeight: built.blockhashWithMetadata.lastValidBlockHeight,
        quote: {
          side: input.side,
          inputMint: params.inputMint!,
          outputMint: params.outputMint!,
          inAmount: built.inAmount,
          outAmount: built.outAmount,
          minOutAmount: built.otherAmountThreshold,
          inDecimals,
          outDecimals,
          sizeUsd,
          priceImpactPct,
          routeLabels: [...new Set(built.routePlan.map((r) => r.swapInfo.label).filter((l): l is string => !!l))],
          slippageBps: built.slippageBps ?? SLIPPAGE_BPS,
          feeBps: fee.feeAccount ? PLATFORM_FEE_BPS : 0,
          feeReason: fee.reason,
        },
      },
    };
  } catch (err) {
    console.error("swap build failed", err instanceof Error ? err.message : String(err));
    if (err instanceof Upstream) {
      if (err.status === 400 || err.status === 404) return { status: "no_route" };
      return { status: "error", busy: err.status === 429 };
    }
    return { status: "error", busy: false };
  }
}
