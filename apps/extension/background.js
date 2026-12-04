const API = "https://checkify.checkify-worker.workers.dev";
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "checkify:check") return;
  const size = Number(msg.size);
  if (!MINT.test(String(msg.mint)) || !(size > 0)) {
    reply({ status: 400, body: { message: "Invalid mint or size." } });
    return;
  }
  fetch(`${API}/check?mint=${encodeURIComponent(msg.mint)}&size=${size}`)
    .then(async (res) => reply({ status: res.status, body: await res.json().catch(() => ({})) }))
    .catch(() => reply({ status: 0, body: {} }));
  return true;
});
