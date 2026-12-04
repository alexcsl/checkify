const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const OTHER_CHAIN = /^0x[0-9a-fA-F]{40,64}$/;
const pairCache = new Map();

async function mintFromDexScreener(pair) {
  if (pairCache.has(pair)) return pairCache.get(pair);
  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${pair}`);
    const data = await res.json();
    const mint = data?.pairs?.[0]?.baseToken?.address ?? data?.pair?.baseToken?.address ?? pair;
    pairCache.set(pair, mint);
    return mint;
  } catch {
    return pair;
  }
}

/** Returns { kind: "solana", mint } | { kind: "other" } | { kind: "none" } for the current page. */
async function readPage() {
  const parts = location.pathname.split("/").filter(Boolean);
  if (location.hostname === "pump.fun") {
    const i = parts.indexOf("coin");
    const id = i >= 0 ? parts[i + 1] : null;
    if (!id) return { kind: "none" };
    if (MINT.test(id)) return { kind: "solana", mint: id };
    return { kind: "other" };
  }
  if (parts.length < 2) return { kind: "none" };
  if (parts[0] !== "solana") return OTHER_CHAIN.test(parts[1]) || parts[1].length > 20 ? { kind: "other" } : { kind: "none" };
  if (!MINT.test(parts[1])) return { kind: "none" };
  return { kind: "solana", mint: await mintFromDexScreener(parts[1]) };
}

function pill() {
  let el = document.getElementById("checkify-exit");
  if (el) return el;
  el = document.createElement("button");
  el.id = "checkify-exit";
  el.type = "button";
  el.addEventListener("click", togglePanel);
  document.body.appendChild(el);
  return el;
}

function closePanel() {
  document.getElementById("checkify-panel")?.remove();
  document.getElementById("checkify-exit")?.setAttribute("aria-expanded", "false");
}

function togglePanel() {
  if (state.kind !== "solana") return;
  if (document.getElementById("checkify-panel")) {
    closePanel();
    return;
  }
  const host = document.createElement("div");
  host.id = "checkify-panel";
  document.body.appendChild(host);
  document.getElementById("checkify-exit")?.setAttribute("aria-expanded", "true");
  globalThis.CheckifyPanel.mount(host, state.mint, { onClose: closePanel });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePanel();
});

let lastPath = "";
let state = { kind: "none" };
async function update() {
  if (location.pathname === lastPath) return;
  lastPath = location.pathname;
  const next = await readPage();
  if (location.pathname !== lastPath) return;
  if (next.kind !== state.kind || next.mint !== state.mint) closePanel();
  state = next;
  if (state.kind === "none") {
    document.getElementById("checkify-exit")?.remove();
    return;
  }
  const el = pill();
  if (state.kind === "solana") {
    el.className = "";
    el.disabled = false;
    el.setAttribute("aria-expanded", document.getElementById("checkify-panel") ? "true" : "false");
    el.innerHTML = '<span class="checkify-dot"></span>Check exit';
    el.title = "See what you get back if you sell right after buying";
  } else {
    el.className = "is-muted";
    el.disabled = true;
    el.removeAttribute("aria-expanded");
    el.innerHTML = '<span class="checkify-dot"></span>Checkify: Solana tokens only';
    el.title = "This token is on another chain. Checkify checks Solana tokens.";
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "checkify:state") return;
  lastPath = "";
  update().then(() => reply(state));
  return true;
});

update();
setInterval(update, 1000);
