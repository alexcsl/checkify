const CHECKIFY = "https://usecheckify.vercel.app/#/?mint=";
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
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
    return null;
  }
}

async function currentMint() {
  const parts = location.pathname.split("/").filter(Boolean);
  if (location.hostname === "pump.fun") {
    const id = parts[0] === "coin" ? parts[1] : null;
    return id && MINT.test(id) ? id : null;
  }
  if (parts[0] === "solana" && parts[1] && MINT.test(parts[1])) return mintFromDexScreener(parts[1]);
  return null;
}

function button() {
  let el = document.getElementById("checkify-exit");
  if (el) return el;
  el = document.createElement("a");
  el.id = "checkify-exit";
  el.target = "_blank";
  el.rel = "noopener";
  el.innerHTML = '<span class="checkify-dot"></span>Check exit';
  el.title = "See what you get back if you sell right after buying (Checkify)";
  document.body.appendChild(el);
  return el;
}

let lastPath = "";
async function update() {
  if (location.pathname === lastPath) return;
  lastPath = location.pathname;
  const mint = await currentMint();
  if (location.pathname !== lastPath) return;
  if (!mint) {
    document.getElementById("checkify-exit")?.remove();
    return;
  }
  button().href = CHECKIFY + encodeURIComponent(mint);
}

update();
setInterval(update, 1000);
