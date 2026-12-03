import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DataDeps, MarketSnapshot } from "@checkify/core";
import { fetchSnapshot as coreFetchSnapshot } from "../snapshot.ts";
import { fixtureFetch } from "../http.ts";
import type { FixtureStore, StoredResponse } from "../http.ts";

export function fsStore(fixtureDir: string): FixtureStore {
  return {
    async read(mint, hash) {
      try {
        return JSON.parse(await readFile(join(fixtureDir, "http", mint, `${hash}.json`), "utf8")) as StoredResponse;
      } catch {
        return null;
      }
    },
    async write(mint, hash, entry) {
      const dir = join(fixtureDir, "http", mint);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${hash}.json`), JSON.stringify(entry, null, 2));
    },
  };
}

export async function fetchSnapshot(mint: string, sizeUsd: number, deps: DataDeps): Promise<MarketSnapshot> {
  if (deps.mode === "live") return coreFetchSnapshot(mint, sizeUsd, deps);
  const fixtureDir = deps.fixtureDir ?? "fixtures";
  const wrapped = fixtureFetch(deps.mode, mint, fsStore(fixtureDir), deps.rpcUrl, deps.fetch ?? fetch);
  return coreFetchSnapshot(mint, sizeUsd, { ...deps, mode: "live", fetch: wrapped });
}
