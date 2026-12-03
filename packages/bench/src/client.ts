import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const CG_BASE = "https://pro-api.coingecko.com/api/v3";
export const CG_NET = "/onchain/networks/solana";

export interface Env {
  cgKey: string;
  jupKey?: string;
  rpcUrl: string;
}

export function loadEnv(): Env {
  const file: Record<string, string> = {};
  try {
    for (const line of readFileSync(resolve(repoRoot, ".env"), "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && m[1] && m[2] !== undefined) file[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
  const cgKey = file.COINGECKO_API_KEY ?? process.env.COINGECKO_API_KEY;
  if (!cgKey) {
    console.error("COINGECKO_API_KEY missing in .env");
    process.exit(1);
  }
  return {
    cgKey,
    jupKey: file.JUPITER_API_KEY || process.env.JUPITER_API_KEY || undefined,
    rpcUrl: file.SOLANA_RPC_URL || process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function scheduler(gapMs: number) {
  let nextFree = 0;
  return async () => {
    const now = Date.now();
    const slot = Math.max(now, nextFree);
    nextFree = slot + gapMs;
    if (slot > now) await sleep(slot - now);
  };
}

export interface Client {
  fetch: typeof fetch;
  cgJson(path: string): Promise<any | null>;
  cgCalls(): number;
}

export function createClient(env: Env, opts: { cgGapMs?: number; jupGapMs?: number } = {}): Client {
  const cgSlot = scheduler(opts.cgGapMs ?? 150);
  const jupSlot = scheduler(opts.jupGapMs ?? 650);
  let cgCalls = 0;

  const limited: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const isCg = url.startsWith(CG_BASE);
    const isJup = url.includes("jup.ag");
    for (let attempt = 0; ; attempt++) {
      if (isCg) {
        await cgSlot();
        cgCalls++;
      } else if (isJup) {
        await jupSlot();
      }
      const res = await fetch(input, init);
      if (res.status === 429 && attempt < 2 && (isCg || isJup)) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      return res;
    }
  };

  return {
    fetch: limited,
    cgCalls: () => cgCalls,
    async cgJson(path) {
      try {
        const res = await limited(`${CG_BASE}${path}`, {
          headers: { "x-cg-pro-api-key": env.cgKey, accept: "application/json" },
        });
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      }
    },
  };
}
