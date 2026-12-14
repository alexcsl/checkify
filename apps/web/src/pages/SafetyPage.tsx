import { useEffect, useRef, useState } from "react";
import { shortAddress } from "../format.ts";

const REPO = "https://github.com/alexcsl/checkify";
const EXTENSION_RELEASE = `${REPO}/releases/tag/extension-v0.4.2`;
const API = "https://checkify.checkify-worker.workers.dev";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BLINK = `https://dial.to/?action=${encodeURIComponent(`solana-action:${API}/actions/check?mint=${BONK}&size=500`)}`;

const channels: { name: string; body: string; link: string; href: string }[] = [
  {
    name: "Chrome extension",
    body: "A Check exit button on pump.fun and DexScreener. Reads only the page URL.",
    link: "Download v0.4.2",
    href: EXTENSION_RELEASE,
  },
  {
    name: "Telegram bot",
    body: "Check a token in chat. Get an alert when its exit gets worse.",
    link: "@Checkify_SOL_Bot",
    href: "https://t.me/Checkify_SOL_Bot",
  },
  {
    name: "Solana Blink",
    body: "The verdict and exit line as a Blink, with buy buttons only when the market holds or is Caution.",
    link: "Open the BONK Blink",
    href: BLINK,
  },
  {
    name: "MCP",
    body: `check_token and resolve_token for agents, at ${API}/mcp.`,
    link: "Setup",
    href: `${REPO}#mcp-usage`,
  },
  {
    name: "x402",
    body: "Paid checks for agents, 0.01 USDC per call on Solana, no rate limit.",
    link: "How to pay",
    href: `${REPO}#paid-checks-for-agents-x402`,
  },
];

const feeAddresses: { label: string; address: string }[] = [
  { label: "Fee wallet", address: "3HbFQLDhsQDBXVw6ZuwMvTM9cDkmcj5zLkKFBjSNHrbs" },
  { label: "SOL fee account", address: "2Wy1h8pBD2Fen9J8UHmdW8xmTFrCYK6X3GAE88QEUnLf" },
  { label: "USDC fee account", address: "Dyu5jjLXybc8tshgwBtbMTrwJnj8SvKFqwLd8ZFrqN4q" },
];

const facts: { title: string; body: string }[] = [
  { title: "No sign-up", body: "Check tokens without an account or wallet." },
  { title: "No custody", body: "We never hold funds or keys. You sign every swap." },
  { title: "No token", body: "There is no Checkify token or airdrop. Anyone offering one is not us." },
  { title: "One fee", body: "0.3% on swaps you make here. Checks are free." },
  { title: "Open source", body: "Every rule, limit and line of code is on GitHub." },
  { title: "Public track record", body: "We grade past verdicts a day later, in public." },
];

export function SafetyPage() {
  return (
    <article className="pg safety" aria-labelledby="safety-title">
      <header className="pg-head">
        <h1 id="safety-title">Safety and fees</h1>
        <p>What Checkify can do, and how to verify it.</p>
      </header>

      <dl className="fact-grid pg-facts">
        {facts.map((f) => (
          <div key={f.title}>
            <dt>{f.title}</dt>
            <dd>{f.body}</dd>
          </div>
        ))}
      </dl>

      <section className="pg-section" aria-labelledby="safety-swap">
        <h2 id="safety-swap">When you buy or sell</h2>
        <p className="pg-body">
          A buy signed here spends SOL; a sell returns USDC. Both use Jupiter and your wallet shows the amounts before anything
          is sent. Without a connected wallet, the buy link opens Jupiter with USDC. Transactions grant us no later access.
          Close the wallet prompt and nothing happens.
        </p>
        <p className="pg-body pg-warn">Never share your seed phrase or private key. We never ask.</p>
      </section>

      <section className="pg-section" aria-labelledby="safety-fee">
        <h2 id="safety-fee">Where the fee goes</h2>
        <p className="pg-body">
          The 0.3% goes to Checkify, collected through Jupiter's platform fee, in SOL on buys and USDC on sells. It is shown
          before you sign. Every payment is public:
        </p>
        <ul className="pg-addresses">
          {feeAddresses.map((f) => (
            <li key={f.address}>
              <span className="pg-address-label">{f.label}</span>
              <code title={f.address}>{shortAddress(f.address)}</code>
              <CopyButton value={f.address} label={f.label} />
              <a href={`https://solscan.io/account/${f.address}`} target="_blank" rel="noreferrer" className="pg-link">
                Solscan
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="pg-section" aria-labelledby="safety-data">
        <h2 id="safety-data">Where the numbers come from</h2>
        <dl className="pg-sources">
          <div><dt>CoinGecko API</dt><dd>Pools, trades, holders, prices, honeypot flags.</dd></div>
          <div><dt>Jupiter</dt><dd>Buy and sell quotes, and the swap itself.</dd></div>
          <div><dt>Solana RPC</dt><dd>Mint and freeze authority, supply.</dd></div>
        </dl>
        <p className="pg-note">A pass today can fail tomorrow. Not financial advice.</p>
      </section>

      <section className="pg-section" aria-labelledby="safety-use">
        <h2 id="safety-use">Use it elsewhere</h2>
        <ul className="pg-channels">
          {channels.map((c) => (
            <li key={c.name}>
              <strong>{c.name}</strong>
              <span>{c.body}</span>
              <a className="pg-link" href={c.href} target="_blank" rel="noreferrer">{c.link}</a>
            </li>
          ))}
        </ul>
      </section>

    </article>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button type="button" className="pg-copy" onClick={() => void copy()} aria-label={`Copy ${label} address`}>
      {copied ? "Copied" : "Copy"}
      <span className="sr-only" aria-live="polite">{copied ? "Copied" : ""}</span>
    </button>
  );
}
