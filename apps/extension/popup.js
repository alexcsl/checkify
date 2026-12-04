const CHECKIFY = "https://usecheckify.vercel.app/#/?mint=";
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const status = document.getElementById("status");
const mintEl = document.getElementById("mint");
const open = document.getElementById("open");

function openCheck(mint) {
  chrome.tabs.create({ url: CHECKIFY + encodeURIComponent(mint) });
  window.close();
}

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "checkify:state" }, (state) => {
    if (chrome.runtime.lastError || !state) {
      status.textContent = "Open a token on pump.fun or DexScreener, or paste a mint below.";
      return;
    }
    if (state.kind === "solana") {
      status.textContent = "Solana token on this page:";
      mintEl.textContent = state.mint;
      mintEl.hidden = false;
      open.hidden = false;
      open.onclick = () => openCheck(state.mint);
    } else if (state.kind === "other") {
      status.textContent = "This token is on another chain. Checkify checks Solana tokens only.";
    } else {
      status.textContent = "No token on this page. Open a coin, or paste a mint below.";
    }
  });
});

document.getElementById("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const value = document.getElementById("paste").value.trim();
  if (!MINT.test(value)) {
    document.getElementById("err").hidden = false;
    return;
  }
  openCheck(value);
});
