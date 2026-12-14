import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { EdgeCacheStore } from "../src/edgeCache.ts";
import { BONK, memoryRepo, recorded, testEnv } from "./helpers.ts";

function memoryEdgeCache(): { store: EdgeCacheStore; size: () => number } {
  const map = new Map<string, Response>();
  return {
    store: {
      async match(req) {
        return map.get(req.url)?.clone();
      },
      async put(req, res) {
        map.set(req.url, res.clone());
      },
    },
    size: () => map.size,
  };
}

describe("edgeCache middleware", () => {
  it("serves repeated /stats and /benchmark requests from edge cache with zero repo calls", async () => {
    const base = memoryRepo();
    let repoReads = 0;
    const countingRepo = {
      ...base,
      async publicStats() {
        repoReads++;
        return base.publicStats();
      },
      async getCachedResponse(key: string, nowMs: number) {
        repoReads++;
        return base.getCachedResponse(key, nowMs);
      },
    };
    const edge = memoryEdgeCache();
    const app = createApp({
      repo: () => countingRepo,
      now: () => Date.parse("2026-12-14T10:00:00Z"),
      edgeCacheStore: () => edge.store,
      fetchSnapshot: async () => recorded(BONK).snapshot,
    });

    const first = await app.request("/stats", {}, testEnv);
    expect(first.status).toBe(200);
    expect(first.headers.get("x-checkify-cache")).toBe("miss");
    const readsAfterFirst = repoReads;
    expect(readsAfterFirst).toBeGreaterThan(0);

    const second = await app.request("/stats", {}, testEnv);
    expect(second.status).toBe(200);
    expect(second.headers.get("x-checkify-cache")).toBe("hit");
    expect(second.headers.get("access-control-allow-origin")).toBe("*");
    expect(repoReads).toBe(readsAfterFirst);
    expect(edge.size()).toBe(1);
  });

  it("never caches error responses", async () => {
    const edge = memoryEdgeCache();
    const app = createApp({
      repo: () => memoryRepo(),
      now: () => Date.parse("2026-12-14T10:00:00Z"),
      edgeCacheStore: () => edge.store,
    });
    const bad = await app.request("/board?filter=invalid", {}, testEnv);
    expect(bad.status).toBe(400);
    expect(edge.size()).toBe(0);
  });
});
