export class ReplayMissError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayMissError";
  }
}

export const RPC_PLACEHOLDER = "rpc://solana";
const SECRET_PARAMS = /^(api[-_]?key|key|token|x-cg-pro-api-key|x_cg_pro_api_key)$/i;

export function canonicalUrl(url: string, rpcUrl?: string): string {
  if (rpcUrl && url === rpcUrl) return RPC_PLACEHOLDER;
  try {
    const u = new URL(url);
    const names: string[] = [];
    u.searchParams.forEach((_, k) => names.push(k));
    for (const k of names) if (SECRET_PARAMS.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return url;
  }
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface RequestKey {
  method: string;
  url: string;
  body: string;
}

export async function requestKey(method: string, url: string, body: string, rpcUrl?: string) {
  const canon = canonicalUrl(url, rpcUrl);
  const hash = await sha256Hex(`${method.toUpperCase()}\n${canon}\n${body}`);
  return { hash, method: method.toUpperCase(), url: canon, body };
}

export interface StoredResponse {
  method: string;
  url: string;
  body: string;
  status: number;
  contentType: string;
  responseBody: string;
}

export interface FixtureStore {
  read(mint: string, hash: string): Promise<StoredResponse | null>;
  write(mint: string, hash: string, entry: StoredResponse): Promise<void>;
}

export function fixtureFetch(
  mode: "record" | "replay",
  mint: string,
  store: FixtureStore,
  rpcUrl: string,
  base: typeof fetch,
): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
    const body = typeof init?.body === "string" ? init.body : "";
    const key = await requestKey(method, url, body, rpcUrl);
    if (mode === "replay") {
      const hit = await store.read(mint, key.hash);
      if (!hit) throw new ReplayMissError(`replay miss for ${mint}: ${key.method} ${key.url} ${key.body} (${key.hash})`);
      return new Response(hit.responseBody, { status: hit.status, headers: { "content-type": hit.contentType } });
    }
    const res = await base(input, init);
    const text = await res.text();
    const contentType = res.headers.get("content-type") ?? "application/json";
    await store.write(mint, key.hash, {
      method: key.method,
      url: key.url,
      body: key.body,
      status: res.status,
      contentType,
      responseBody: text,
    });
    return new Response(text, { status: res.status, headers: { "content-type": contentType } });
  };
}
