import { useEffect, useRef, useState } from "react";
import type { Verdict } from "@checkify/core";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { CheckError, buildSwap, swapAvailable } from "../api.ts";
import type { SwapBuild } from "../api.ts";
import { FEE_BPS, feeUsd, shortAddress, usd } from "../format.ts";
import { classifyFailure, connectWallet, sendTransaction, useWallets } from "../wallet.ts";

type Step =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "connected" }
  | { kind: "quoting" }
  | { kind: "quoted"; swap: SwapBuild }
  | { kind: "signing"; swap: SwapBuild }
  | { kind: "sent"; signature: string };

function tokens(raw: string, decimals: number): string {
  const n = Number(raw) / 10 ** decimals;
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : n >= 1 ? 2 : 6 });
}

function sol(lamports: string): string {
  return (Number(lamports) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 4 });
}

const FAILURE_TEXT = {
  rejected: "You rejected the request in your wallet. Nothing was sent.",
  expired: "The quote expired before it landed. Get a new quote and sign again.",
  insufficient: "Your wallet does not have enough SOL for this buy plus network fees.",
  other: "The wallet could not send the transaction. Nothing was charged. Try again.",
} as const;

export function BuyLink({ mint, verdict, sizeUsd }: { mint: string; verdict: Verdict; sizeUsd: number }) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [account, setAccount] = useState<WalletAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const wallets = useWallets();
  const run = useRef(0);

  useEffect(() => {
    run.current++;
    setAcknowledged(false);
    setStep(account ? { kind: "connected" } : { kind: "idle" });
    setError(null);
  }, [mint, sizeUsd]);

  const quoted = step.kind === "quoted" || step.kind === "signing" ? step.swap : null;
  useEffect(() => {
    setExpired(false);
    if (!quoted) return;
    const left = Date.parse(quoted.expiresAt) - Date.now();
    if (left <= 0) return setExpired(true);
    const id = window.setTimeout(() => setExpired(true), left);
    return () => window.clearTimeout(id);
  }, [quoted]);

  const href = `https://jup.ag/swap/USDC-${mint}`;
  const gated = verdict === "fails" && !acknowledged;

  async function connect(w: Wallet) {
    setError(null);
    setStep({ kind: "connecting" });
    try {
      const a = await connectWallet(w);
      setWallet(w);
      setAccount(a);
      setStep({ kind: "connected" });
    } catch (err) {
      setError(classifyFailure(err) === "rejected" ? "You rejected the connection request." : "Could not connect to that wallet.");
      setStep({ kind: "idle" });
    }
  }

  async function review() {
    if (!account) return;
    const id = ++run.current;
    setError(null);
    setStep({ kind: "quoting" });
    try {
      const swap = await buildSwap({ side: "buy", mint, sizeUsd }, account.address);
      if (id === run.current) setStep({ kind: "quoted", swap });
    } catch (err) {
      if (id !== run.current) return;
      setError(err instanceof CheckError ? err.message : "Could not build the swap right now.");
      setStep({ kind: "connected" });
    }
  }

  async function sign(swap: SwapBuild) {
    if (!wallet || !account) return;
    setError(null);
    setStep({ kind: "signing", swap });
    try {
      const signature = await sendTransaction(wallet, account, swap.transaction);
      setStep({ kind: "sent", signature });
    } catch (err) {
      const kind = classifyFailure(err);
      setError(FAILURE_TEXT[kind]);
      if (kind === "expired") setExpired(true);
      setStep({ kind: "quoted", swap });
    }
  }

  function disconnect() {
    run.current++;
    setWallet(null);
    setAccount(null);
    setError(null);
    setStep({ kind: "idle" });
  }

  if (gated) {
    return (
      <section id="buy" tabIndex={-1} className="buy buy-fails" aria-label="Buy">
        <p>
          This market failed the check. If you still want to trade it, confirm that you have read the reasons and accept the
          exit cost shown above.
        </p>
        <button type="button" className="secondary" onClick={() => setAcknowledged(true)}>
          I understand, show the buy link
        </button>
      </section>
    );
  }

  const fallback = (
    <a className="secondary buy-link" href={href} target="_blank" rel="noreferrer">
      Buy on Jupiter
      <span className="sr-only"> (opens jup.ag in a new tab)</span>
    </a>
  );

  return (
    <section id="buy" tabIndex={-1} className={`buy ${verdict === "fails" ? "buy-fails" : ""}`} aria-label="Buy">
      {step.kind === "sent" ? (
        <div className="buy-panel" role="status">
          <p>Sent. The transaction was submitted by your wallet.</p>
          <a className="buy-sig" href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noreferrer">
            {shortAddress(step.signature)} on Solscan
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <button type="button" className="secondary" onClick={() => setStep({ kind: "connected" })}>
            Buy again
          </button>
        </div>
      ) : !swapAvailable || wallets.length === 0 ? (
        <>
          {swapAvailable ? (
            <p>
              No Solana wallet was detected in this browser. Install Phantom, Solflare or Backpack to buy here, or continue on
              Jupiter, which quotes again before you sign and may show a different price.
            </p>
          ) : (
            <p>Opens jup.ag with USDC to this token. Jupiter quotes again before you sign, and that price may differ.</p>
          )}
          {fallback}
        </>
      ) : !account ? (
        <div className="buy-panel">
          <p>Connect a wallet to buy about {usd(sizeUsd)} of this token with SOL. Checkify never holds your funds.</p>
          <p className="fee-note">
            Buying through Checkify adds a {FEE_BPS / 100}% fee ({feeUsd(sizeUsd)} at {usd(sizeUsd)}). The Jupiter link below adds no Checkify fee.
          </p>
          <div className="buy-wallets">
            {wallets.map((w) => (
              <button key={w.name} type="button" className="secondary" disabled={step.kind === "connecting"} onClick={() => connect(w)}>
                {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
                {w.name}
              </button>
            ))}
          </div>
          {fallback}
        </div>
      ) : (
        <div className="buy-panel">
          <p className="buy-who">
            {wallet?.name}: {shortAddress(account.address)}{" "}
            <button type="button" className="buy-text" onClick={disconnect}>
              Disconnect
            </button>
          </p>

          {quoted ? (
            <dl className="buy-quote">
              <div>
                <dt>You pay</dt>
                <dd>{sol(quoted.quote.inAmount)} SOL (about ${quoted.quote.sizeUsd.toLocaleString("en-US")})</dd>
              </div>
              <div>
                <dt>You receive about</dt>
                <dd>{tokens(quoted.quote.outAmount, quoted.quote.outDecimals)}</dd>
              </div>
              <div>
                <dt>Minimum received</dt>
                <dd>
                  {tokens(quoted.quote.minOutAmount, quoted.quote.outDecimals)} ({quoted.quote.slippageBps / 100}% slippage)
                </dd>
              </div>
              <div>
                <dt>Checkify fee</dt>
                <dd>{quoted.quote.feeBps > 0 ? `${quoted.quote.feeBps / 100}% (${quoted.quote.feeBps} bps), included in the price` : "No platform fee on this buy"}</dd>
              </div>
              <div>
                <dt>Price impact</dt>
                <dd>{quoted.quote.priceImpactPct < 0.01 ? "under 0.01%" : `${quoted.quote.priceImpactPct.toFixed(2)}%`}</dd>
              </div>
              <div>
                <dt>Route</dt>
                <dd>{quoted.quote.routeLabels.join(", ") || "Jupiter"}</dd>
              </div>
            </dl>
          ) : null}

          {error && (
            <p className="buy-error" role="alert">
              {error}
            </p>
          )}

          {quoted ? (
            <>
              <p className="buy-note">This is a quote, not a guarantee. The final amount depends on the market when your transaction lands.</p>
              {expired ? (
                <button type="button" className="primary" onClick={review}>
                  Quote expired, get a new quote
                </button>
              ) : (
                <button type="button" className="primary" disabled={step.kind === "signing"} onClick={() => sign(quoted)}>
                  {step.kind === "signing" ? "Waiting for your wallet" : "Sign in wallet"}
                </button>
              )}
            </>
          ) : (
            <button type="button" className="primary" disabled={step.kind === "quoting"} onClick={review}>
              {step.kind === "quoting" ? "Getting quote" : "Review buy"}
            </button>
          )}
          {fallback}
        </div>
      )}
    </section>
  );
}
