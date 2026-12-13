(() => {
  const SITE = "https://usecheckify.vercel.app";
  const PASS_LOSS = 5;
  const NO_ROUTE = "No single sell route at this size";
  const NO_ROUTE_DETAIL = "Jupiter could not sell the full amount back into the current pool in one swap. Smaller sells still route.";
  const CONTEXT_ONLY = ["volume_concentration", "launch_bundle"];
  const SIZES = [100, 500, 1000, 5000];
  const VERDICT = {
    holds: ["Market holds", "Every deciding signal passed at this trade size."],
    caution: ["Caution", "At least one signal is outside its pass range."],
    fails: ["Market fails", "At least one signal crossed its fail threshold. Getting out may cost more than the chart suggests."],
    insufficient: ["Not verified", "Checkify could not verify this market: there is not enough trade or pool data yet. Unverified long-tail tokens often go bad."],
  };
  const LABEL = {
    exit_test: "Exit test",
    liquidity_age: "Liquidity and age",
    pool_divergence: "Price gap between pools",
    turnover: "Volume against liquidity",
    size_uniformity: "Trade-size uniformity",
    holder_concentration: "Holder concentration",
    authorities: "Mint and freeze authorities",
    sample_sufficiency: "Sample size",
    volume_concentration: "Volume concentration",
    round_trip_wallets: "Round-trip wallets",
    launch_bundle: "Launch bundle",
  };

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .p { --bg:#0e0e10; --surface:#161619; --line:#2a2a2f; --ink:#ececef; --muted:#a1a1aa; --pass:#4dc79b; --caution:#eab54b; --fail:#ff7a70;
      width: 100%; color: var(--ink); background: var(--bg); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:12px; }
    .brand { display:flex; align-items:center; gap:8px; font-weight:700; font-size:15px; }
    .brand i { width:8px; height:8px; border-radius:50%; background:var(--pass); }
    .x { border:0; background:none; color:var(--muted); font-size:20px; line-height:1; cursor:pointer; padding:4px 6px; border-radius:6px; }
    .x:hover { color:var(--ink); background:var(--surface); }
    .sizes { display:flex; gap:6px; margin-bottom:12px; }
    .sizes button { flex:1; height:30px; border:1px solid var(--line); border-radius:999px; background:var(--surface); color:var(--muted); font:600 12px system-ui, sans-serif; cursor:pointer; }
    .sizes button[aria-pressed="true"] { background:var(--ink); color:#18181b; border-color:var(--ink); }
    .token { margin:0; color:var(--muted); font-size:13px; }
    .verdict { margin:2px 0 4px; font-size:24px; font-weight:700; letter-spacing:-0.02em; }
    .summary { margin:0 0 12px; color:var(--muted); font-size:13px; }
    .v-holds .verdict, .v-holds .out { color:var(--pass); }
    .v-caution .verdict, .v-caution .out { color:var(--caution); }
    .v-fails .verdict, .v-fails .out { color:var(--fail); }
    .card { padding:14px; border:1px solid var(--line); border-radius:12px; background:var(--surface); margin-bottom:10px; }
    .amounts { display:flex; justify-content:space-between; align-items:end; }
    .amounts small { display:block; color:var(--muted); font-size:12px; }
    .amounts b { font-size:24px; letter-spacing:-0.02em; }
    .amounts b.nr { font-size:15px; letter-spacing:0; color:var(--fail); }
    .nr-detail { margin:10px 0 0; color:var(--muted); font-size:12.5px; }
    td.nr { color:var(--fail); }
    .amounts div:last-child { text-align:right; }
    .bar { position:relative; height:8px; margin:12px 0 8px; border-radius:999px; overflow:hidden;
      background:repeating-linear-gradient(-45deg, var(--fail) 0 4px, color-mix(in srgb, var(--fail) 55%, transparent) 4px 8px); }
    .bar span { position:absolute; inset:0 auto 0 0; background:var(--ink); border-radius:999px; }
    .foot { display:flex; justify-content:space-between; color:var(--muted); font-size:13px; }
    .foot b { color:var(--ink); }
    .mono { font-family: ui-monospace, Consolas, monospace; }
    table { width:100%; border-collapse:collapse; font-size:13px; }
    th, td { padding:6px 0; text-align:right; border-top:1px solid var(--line); }
    th:first-child, td:first-child { text-align:left; }
    th { color:var(--muted); font-weight:500; border-top:0; }
    .safe { margin:0 0 10px; font-size:13px; color:var(--muted); }
    .safe b { color:var(--ink); }
    .sig { list-style:none; margin:0 0 10px; padding:0; }
    .sig li { padding:8px 10px; margin-bottom:6px; border-left:3px solid var(--caution); background:var(--surface); border-radius:6px; font-size:12.5px; color:var(--muted); }
    .sig li.fail { border-color:var(--fail); }
    .sig li strong { display:block; color:var(--ink); font-size:13px; }
    .ok { margin:0 0 10px; font-size:13px; color:var(--muted); }
    .meta { margin:0 0 12px; font-size:12px; color:var(--muted); }
    .full { display:flex; align-items:center; justify-content:center; height:40px; border-radius:999px; background:var(--ink); color:#18181b; font-weight:600; text-decoration:none; }
    .full:active, .sizes button:active { transform:translateY(1px); }
    .err { color:var(--fail); margin:8px 0; }
    .sk { border-radius:10px; background:linear-gradient(90deg, var(--surface) 25%, #222227 50%, var(--surface) 75%); background-size:200% 100%; animation:sh 1.2s infinite linear; margin-bottom:10px; }
    @keyframes sh { from { background-position:200% 0; } to { background-position:-200% 0; } }
    @media (prefers-reduced-motion: reduce) { .sk { animation:none; } }
    .attr { margin:10px 0 0; font-size:11px; color:var(--muted); text-align:center; }
    .mult { color:var(--muted); font-size:11px; }
    .ctx { color:var(--muted); }
    .ctx-h { margin:0 0 6px; font-size:12px; color:var(--muted); }
    .ctx .sig li { border-color:var(--line); }
    .attr a { color:var(--muted); }
  `;

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const usd = (n) => {
    const whole = Math.abs(n - Math.round(n)) < 0.005;
    const d = Math.abs(n) >= 100 && whole ? 0 : 2;
    return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d });
  };
  const cents = (n) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const back = (out, inUsd) => (out >= inUsd ? usd(out) : cents(Math.floor(out * 100 + 1e-6) / 100));
  const lost = (inUsd, out) => (out >= inUsd ? usd(0) : cents(Math.ceil((inUsd - out) * 100 - 1e-6) / 100));
  const pct = (n) => {
    const abs = Math.abs(n);
    const d = abs > 0 && abs < 1 ? 2 : 1;
    const shown = abs > 0 && abs < 0.01 ? 0.01 : Number(abs.toFixed(d));
    return `${shown === 0 ? "" : n > 0 ? "-" : "+"}${shown.toFixed(d)}%`;
  };
  const humanize = (text) =>
    String(text ?? "").replace(/\b(\d+(?:\.\d+)?) minutes\b/g, (m, n) => {
      const v = Number(n);
      if (!Number.isFinite(v) || v < 120) return m;
      return v < 2880 ? `${(v / 60).toFixed(1)} hours` : `${(v / 1440).toFixed(1)} days`;
    });

  const quoted = (r) => r.lossPct != null && r.outUsd != null;

  function safeExit(trips) {
    const pts = [...(trips ?? [])].filter((r) => r.inUsd > 0).sort((a, b) => a.inUsd - b.inUsd);
    if (!pts.length) return null;
    const first = pts[0];
    if (!quoted(first) || first.lossPct > PASS_LOSS) {
      return {
        none: true,
        text: first.sellLimit === "exceeds_depth"
          ? `Even ${usd(first.inUsd)} has no single sell route.`
          : `Even ${usd(first.inUsd)} loses more than ${PASS_LOSS}%.`,
      };
    }
    if (pts.every((r) => quoted(r) && r.lossPct <= PASS_LOSS)) return { none: false, text: `over ${usd(pts[pts.length - 1].inUsd)}` };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (quoted(b) && b.lossPct <= PASS_LOSS) continue;
      const v = quoted(b) ? a.inUsd + ((PASS_LOSS - a.lossPct) / (b.lossPct - a.lossPct)) * (b.inUsd - a.inUsd) : a.inUsd;
      return { none: false, text: `about ${usd(Math.floor(v / 10) * 10)}` };
    }
    return null;
  }

  function timeAgo(iso) {
    const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
  }

  function quoteCard(main) {
    const inUsd = Number(main.inUsd);
    if (!quoted(main)) {
      const limited = main.sellLimit === "exceeds_depth";
      return `<div class="card"><div class="amounts"><div><small>You put in</small><b>${usd(inUsd)}</b></div><div><small>You get back</small><b class="nr">${limited ? NO_ROUTE : "No quote"}</b></div></div>
        <p class="nr-detail">${limited ? NO_ROUTE_DETAIL : "Jupiter returned no round-trip quote at this size."}</p></div>`;
    }
    const outUsd = Number(main.outUsd);
    const kept = Math.min(Math.max(outUsd / inUsd, 0), 1) * 100;
    return `<div class="card"><div class="amounts"><div><small>You put in</small><b>${usd(inUsd)}</b></div><div><small>You get back</small><b class="out">${back(outUsd, inUsd)}</b></div></div>
      <div class="bar" role="img" aria-label="${esc(`Returns ${back(outUsd, inUsd)} of ${usd(inUsd)}`)}"><span style="width:${kept}%"></span></div>
      <div class="foot"><span>Round-trip cost <b>${lost(inUsd, outUsd)}</b></span><span class="mono">${pct(Number(main.lossPct))}</span></div></div>`;
  }

  function result(r, size) {
    const [label, summary] = VERDICT[r.verdict] ?? VERDICT.insufficient;
    const symbol = r.token ? String(r.token.symbol).replace(/^\$/, "") : "";
    const name = !r.token
      ? esc(r.mint.slice(0, 4) + "..." + r.mint.slice(-4))
      : !r.token.name || r.token.name.toLowerCase() === symbol.toLowerCase()
        ? esc(symbol)
        : `${esc(r.token.name)} (${esc(symbol)})`;
    const main = r.roundTrips?.find((t) => t.multiplier === 1);
    const deciding = r.signals.filter((s) => !CONTEXT_ONLY.includes(s.id));
    const context = r.signals.filter((s) => CONTEXT_ONLY.includes(s.id) && (s.status === "fail" || s.status === "caution"));
    const flagged = deciding.filter((s) => s.status === "fail" || s.status === "caution");
    flagged.sort((a, b) => (a.status === "fail" ? -1 : 1) - (b.status === "fail" ? -1 : 1));
    const safe = safeExit(r.roundTrips);
    let html = `<div class="v-${esc(r.verdict)}"><p class="token">${name}</p><p class="verdict">${esc(label)}</p><p class="summary">${esc(summary)}</p>`;
    if (main) {
      html += quoteCard(main);
    } else {
      html += `<p class="err">No round-trip quote right now. There may be no route to sell this token.</p>`;
    }
    html += `</div>`;
    if (safe) {
      html += safe.none
        ? `<p class="safe">Safe exit size <b>None.</b> ${esc(safe.text)}</p>`
        : `<p class="safe">Safe exit size <b>${esc(safe.text)}</b> with ${PASS_LOSS}% or less lost</p>`;
    }
    if (r.roundTrips?.length > 1) {
      html += `<table><thead><tr><th>Put in</th><th>Get back</th><th>Cost</th></tr></thead><tbody>${r.roundTrips
        .map((t) => `<tr><td>${usd(t.inUsd)} <span class="mult">${Number(t.multiplier)}x</span></td>${quoted(t)
          ? `<td>${back(t.outUsd, t.inUsd)}</td><td class="mono">${pct(t.lossPct)}</td>`
          : `<td colspan="2" class="nr" title="${esc(t.sellLimit === "exceeds_depth" ? NO_ROUTE_DETAIL : "")}">${t.sellLimit === "exceeds_depth" ? NO_ROUTE : "No quote"}</td>`}</tr>`)
        .join("")}</tbody></table><br>`;
    }
    if (flagged.length) {
      html += `<ul class="sig">${flagged
        .map((s) => `<li class="${esc(s.status)}"><strong>${esc(LABEL[s.id] ?? s.id)}</strong>${esc(humanize(s.reason))}</li>`)
        .join("")}</ul>`;
    } else {
      const passed = deciding.filter((s) => s.status === "pass").length;
      html += `<p class="ok">${passed === deciding.length ? `All ${passed} deciding signals passed.` : `${passed} of ${deciding.length} deciding signals passed. The rest had no data.`}</p>`;
    }
    if (context.length) {
      html += `<div class="ctx"><p class="ctx-h">Context, does not change the verdict</p><ul class="sig">${context
        .map((s) => `<li><strong>${esc(LABEL[s.id] ?? s.id)}</strong>${esc(humanize(s.reason))}</li>`)
        .join("")}</ul></div>`;
    }
    html += `<p class="meta">Confidence ${esc(r.confidence)}. Quoted ${timeAgo(r.asOf)} from ${r.sample.trades.toLocaleString("en-US")} trades by ${r.sample.wallets.toLocaleString("en-US")} wallets.</p>
      <a class="full" href="${SITE}/#/?mint=${encodeURIComponent(r.mint)}&size=${size}" target="_blank" rel="noopener">Open full check</a>`;
    return html;
  }

  /** Renders the exit analysis for `mint` into `host`. Returns nothing; refetches when the size changes. */
  function mount(host, mint, { onClose, size = 500 } = {}) {
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    let current = size;
    let request = 0;

    async function load() {
      const id = ++request;
      let settled = false;
      draw(`<div class="sk" style="height:18px;width:50%"></div><div class="sk" style="height:30px;width:70%"></div><div class="sk" style="height:118px"></div><div class="sk" style="height:90px"></div>`);
      chrome.runtime
        .sendMessage({ type: "checkify:quote", mint, size: current })
        .then((q) => {
          const main = q?.status === 200 ? q.body?.roundTrips?.find((t) => t.multiplier === 1) : null;
          if (settled || id !== request || !main) return;
          draw(`<p class="token">Exit quoted. Scoring the market...</p><div class="sk" style="height:30px;width:60%"></div>${quoteCard(main)}<div class="sk" style="height:90px"></div>`);
        })
        .catch(() => {});
      try {
        const res = await chrome.runtime.sendMessage({ type: "checkify:check", mint, size: current });
        settled = true;
        if (id !== request) return;
        if (!res || res.status === 0) throw new Error("offline");
        const body = res.body;
        if (res.status !== 200) {
          const msg = res.status === 404 ? "No pools found for this token yet." : res.status === 429 ? "Too many checks in a row. Try again in a minute." : body.message ?? "The check failed. Try again.";
          draw(`<p class="err">${esc(msg)}</p>`);
          return;
        }
        draw(result(body, current));
      } catch {
        if (id === request) draw(`<p class="err">Could not reach Checkify. Check your connection and try again.</p>`);
      }
    }

    function draw(body) {
      root.innerHTML = `<style>${CSS}</style><div class="p">
        <div class="head"><span class="brand"><i></i>Checkify exit check</span>${onClose ? `<button class="x" aria-label="Close">&times;</button>` : ""}</div>
        <div class="sizes" role="group" aria-label="Trade size">${SIZES.map((s) => `<button data-size="${s}" aria-pressed="${s === current}">$${s.toLocaleString("en-US")}</button>`).join("")}</div>
        ${body}
        <p class="attr">Data provided by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko</a>. Quotes: Jupiter. Not financial advice.</p>
      </div>`;
      root.querySelector(".x")?.addEventListener("click", onClose);
      root.querySelectorAll(".sizes button").forEach((b) =>
        b.addEventListener("click", () => {
          current = Number(b.dataset.size);
          load();
        }),
      );
    }

    load();
  }

  globalThis.CheckifyPanel = { mount };
})();
