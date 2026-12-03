import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchSnapshot } from "../src/node/fixtures.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const env: Record<string, string> = {};
try {
  for (const line of readFileSync(resolve(root, ".env"), "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[1] && m[2] !== undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}

const mint = process.argv[2];
const sizeUsd = Number(process.argv[3] ?? 500);
const cgKey = env.COINGECKO_API_KEY ?? process.env.COINGECKO_API_KEY;
if (!mint || !Number.isFinite(sizeUsd) || sizeUsd <= 0) {
  console.error("usage: record.ts <mint> [sizeUsd]");
  process.exit(1);
}
if (!cgKey) {
  console.error("COINGECKO_API_KEY missing in .env");
  process.exit(1);
}

const fixtureDir = resolve(root, "fixtures");
const snapshot = await fetchSnapshot(mint, sizeUsd, {
  cgKey,
  jupKey: env.JUPITER_API_KEY || undefined,
  rpcUrl: env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
  mode: "record",
  fixtureDir,
});

mkdirSync(resolve(fixtureDir, "snapshots"), { recursive: true });
writeFileSync(resolve(fixtureDir, "snapshots", `${mint}.json`), JSON.stringify({ sizeUsd, snapshot }, null, 2));
console.log(
  `${mint} size=${sizeUsd} token=${snapshot.token?.symbol ?? null} pools=${snapshot.pools.length} trades=${snapshot.trades?.length ?? null} ` +
    `traders=${snapshot.topTraders?.length ?? null} holders=${snapshot.topHolders?.length ?? null} roundTrips=${snapshot.roundTrips?.length ?? null}`,
);
