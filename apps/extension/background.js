const API = "https://checkify.checkify-worker.workers.dev";
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TTL_MS = 60_000;
const cache = new Map();

function get(path, key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetch(`${API}${path}`)
    .then(async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) }))
    .catch(() => ({ status: 0, body: {} }));
  cache.set(key, { at: Date.now(), promise });
  promise.then((r) => {
    if (r.status !== 200) cache.delete(key);
  });
  for (const [k, v] of cache) if (Date.now() - v.at >= TTL_MS) cache.delete(k);
  return promise;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "checkify:check" && msg?.type !== "checkify:quote") return;
  const size = Number(msg.size);
  if (!MINT.test(String(msg.mint)) || !(size > 0)) {
    reply({ status: 400, body: { message: "Invalid mint or size." } });
    return;
  }
  const route = msg.type === "checkify:check" ? "check" : "quote";
  get(`/${route}?mint=${encodeURIComponent(msg.mint)}&size=${size}`, `${route}:${msg.mint}:${size}`).then(reply);
  return true;
});
