const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const status = document.getElementById("status");
const form = document.getElementById("form");

function show(mint) {
  CheckifyPanel.mount(document.getElementById("panel"), mint);
  status.hidden = true;
  form.querySelector("label").textContent = "Check another mint";
}

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "checkify:state" }, (state) => {
    if (chrome.runtime.lastError || !state) {
      status.textContent = "Open a token on pump.fun or DexScreener, or paste a mint.";
      return;
    }
    if (state.kind === "solana") show(state.mint);
    else if (state.kind === "other") status.textContent = "This token is on another chain. Checkify checks Solana tokens only.";
    else status.textContent = "No token on this page. Open a coin, or paste a mint.";
  });
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const value = document.getElementById("paste").value.trim();
  const err = document.getElementById("err");
  err.hidden = MINT.test(value);
  if (MINT.test(value)) show(value);
});
