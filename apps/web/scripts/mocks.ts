import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import type { MarketSnapshot } from "../../../packages/core/src/types.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "../../..");
const snapshotDir = join(root, "fixtures/snapshots");
const outDir = resolve(here, "../src/mocks");

const core = await import(pathToFileURL(join(root, "packages/core/src/index.ts")).href);

await mkdir(outDir, { recursive: true });
const index: { mint: string; symbol: string; name: string; verdict: string }[] = [];

for (const file of await readdir(snapshotDir)) {
  if (!file.endsWith(".json")) continue;
  const { sizeUsd, snapshot } = JSON.parse(await readFile(join(snapshotDir, file), "utf8")) as {
    sizeUsd: number;
    snapshot: MarketSnapshot;
  };
  const result = core.score(snapshot, sizeUsd);
  const token = snapshot.token ? { symbol: snapshot.token.symbol, name: snapshot.token.name } : null;
  const trades = (snapshot.trades ?? []).map((t) => ({
    wallet: t.wallet,
    kind: t.kind,
    volumeUsd: Math.round(t.volumeUsd * 100) / 100,
  }));
  await writeFile(join(outDir, `${snapshot.mint}.json`), JSON.stringify({ ...result, token, trades }));
  index.push({ mint: snapshot.mint, symbol: token?.symbol ?? "", name: token?.name ?? "", verdict: result.verdict });
  console.log(`${snapshot.mint} ${result.verdict} (${trades.length} trades)`);
}

await writeFile(join(outDir, "index.json"), JSON.stringify(index, null, 2));
