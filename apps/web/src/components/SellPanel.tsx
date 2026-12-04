import { useEffect, useRef, useState } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { CheckError, buildSwap } from "../api.ts";
import type { PortfolioRow, SwapBuild } from "../api.ts";
import { shortAddress, usd } from "../format.ts";
import { classifyFailure, sendTransaction } from "../wallet.ts";

type Step =
  | { kind: "quoting" }
  | { kind: "quoted"; swap: SwapBuild }
  | { kind: "signing"; swap: SwapBuild }
  | { kind: "sent"; signature: string }
  | { kind: "failed" };

const FAILURE_TEXT = {
  rejected: "You rejected the request in your wallet. Nothing was sent.",
  expired: "The quote expired before it landed. Get a new quote and sign again.",
  insufficient: "The wallet is short of SOL for network fees, or holds fewer tokens than when this wallet was checked. Re-check the wallet and try again.",
  other: "The wallet could not send the transaction. Nothing was charged. Try again.",
} as const;

function units(raw: string, decimals: number): string {
  const n = Number(raw) / 10 ** decimals;
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : n >= 1 ? 2 : 6 });
}

export function SellPanel({
  row,
  wallet,
  account,
  onClose,
  onSent,
}: {
  row: PortfolioRow;
  wallet: Wallet;
  account: WalletAccount;
  onClose: () => void;
  onSent: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [step, setStep] = useState<Step>({ kind: "quoting" });
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const run = useRef(0);
  const label = row.symbol ? row.symbol.replace(/^\$/, "") : shortAddress(row.mint);

  async function quote() {
    const id = ++run.current;
    setError(null);
    setStep({ kind: "quoting" });
    try {
      const swap = await buildSwap({ side: "sell", mint: row.mint, amount: row.sellRaw }, account.address);
      if (id === run.current) setStep({ kind: "quoted", swap });
    } catch (err) {
      if (id !== run.current) return;
      setError(err instanceof CheckError ? err.message : "Could not build the sale right now.");
      setStep({ kind: "failed" });
    }
  }

  useEffect(() => {
    panelRef.current?.focus();
    void quote();
    return () => {
      run.current++;
    };
  }, [row.mint, row.sellRaw, account.address]);

  const quoted = step.kind === "quoted" || step.kind === "signing" ? step.swap : null;
  useEffect(() => {
    setExpired(false);
    if (!quoted) return;
    const left = Date.parse(quoted.expiresAt) - Date.now();
    if (left <= 0) return setExpired(true);
    const id = window.setTimeout(() => setExpired(true), left);
    return () => window.clearTimeout(id);
  }, [quoted]);

  async function sign(swap: SwapBuild) {
    if (!wallet.accounts.some((a) => a.address === account.address)) {
      setError("Your wallet switched accounts since you connected. Reconnect the wallet, then check it again.");
      return;
    }
    setError(null);
    setStep({ kind: "signing", swap });
    try {
      const signature = await sendTransaction(wallet, account, swap.transaction);
      setStep({ kind: "sent", signature });
      onSent();
    } catch (err) {
      const kind = classifyFailure(err);
      setError(FAILURE_TEXT[kind]);
      if (kind === "expired") setExpired(true);
      setStep({ kind: "quoted", swap });
    }
  }

  return (
    <section className="buy pf-sell" aria-label={`Sell ${label} to USDC`} ref={panelRef} tabIndex={-1}>
      <div className="buy-panel">
        <p className="buy-who">
          Sell {label} to USDC from {shortAddress(account.address)}{" "}
          <button type="button" className="buy-text" onClick={onClose}>
            Close
          </button>
        </p>

        {row.sellRaw !== row.raw && (
          <p className="buy-note">
            Part of this balance sits in a token account other than your main one, so one transaction can sell only the main
            account. The quote below covers that part.
          </p>
        )}
        {step.kind === "sent" ? (
          <div role="status">
            <p>Sent. The transaction was submitted by your wallet.</p>
            <a className="buy-sig" href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noreferrer">
              {shortAddress(step.signature)} on Solscan
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
        ) : (
          <>
            {step.kind === "quoting" && <p className="status-line">Getting a Jupiter quote for {row.sellRaw === row.raw ? "the full balance" : "the main account balance"}.</p>}
            {quoted && (
              <dl className="buy-quote">
                <div>
                  <dt>You sell</dt>
                  <dd>
                    {units(quoted.quote.inAmount, quoted.quote.inDecimals)} {label} (shown at {usd(row.valueUsd)})
                  </dd>
                </div>
                <div>
                  <dt>You receive about</dt>
                  <dd>{units(quoted.quote.outAmount, quoted.quote.outDecimals)} USDC</dd>
                </div>
                <div>
                  <dt>Minimum received</dt>
                  <dd>
                    {units(quoted.quote.minOutAmount, quoted.quote.outDecimals)} USDC ({quoted.quote.slippageBps / 100}% slippage)
                  </dd>
                </div>
                <div>
                  <dt>Checkify fee</dt>
                  <dd>
                    {quoted.quote.feeBps > 0
                      ? `${quoted.quote.feeBps / 100}% (${quoted.quote.feeBps} bps), included in the price`
                      : "No platform fee on this sale"}
                  </dd>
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
            )}
            {error && (
              <p className="buy-error" role="alert">
                {error}
              </p>
            )}
            {quoted ? (
              <>
                <p className="buy-note">This is a quote, not a guarantee. The final amount depends on the market when your transaction lands.</p>
                {expired ? (
                  <button type="button" className="primary" onClick={() => void quote()}>
                    Quote expired, get a new quote
                  </button>
                ) : (
                  <button type="button" className="primary" disabled={step.kind === "signing"} onClick={() => void sign(quoted)}>
                    {step.kind === "signing" ? "Waiting for your wallet" : "Sign sale in wallet"}
                  </button>
                )}
              </>
            ) : (
              step.kind === "failed" && (
                <button type="button" className="secondary" onClick={() => void quote()}>
                  Try again
                </button>
              )
            )}
          </>
        )}
      </div>
    </section>
  );
}
