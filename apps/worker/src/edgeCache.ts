import type { MiddlewareHandler } from "hono";
import type { Env } from "./env.ts";

export interface EdgeCacheStore {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

function defaultEdgeCache(): EdgeCacheStore | null {
  const g = globalThis as { caches?: { default?: EdgeCacheStore } };
  return g.caches?.default ?? null;
}

/**
 * Serves 200 GET responses from Cloudflare's edge cache before touching D1.
 * No-ops in Node/Vitest where caches.default is unavailable unless a store is injected.
 */
export function edgeCache(maxAgeSec: number, getStore: () => EdgeCacheStore | null = defaultEdgeCache): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    if (c.req.method !== "GET") return next();
    const store = getStore();
    if (!store) return next();

    const key = new Request(c.req.url, { method: "GET" });
    try {
      const hit = await store.match(key);
      if (hit) {
        const res = new Response(hit.body, hit);
        res.headers.set("x-checkify-cache", "hit");
        res.headers.set("access-control-allow-origin", "*");
        return res;
      }
    } catch {}

    await next();
    if (c.res.status !== 200) return;

    const toStore = c.res.clone();
    toStore.headers.set("cache-control", `public, max-age=${maxAgeSec}`);
    toStore.headers.set("access-control-allow-origin", "*");
    const write = store.put(key, toStore).catch(() => {});
    try {
      c.executionCtx.waitUntil(write);
    } catch {
      await write;
    }
  };
}
