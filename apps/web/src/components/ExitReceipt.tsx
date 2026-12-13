import type { ReactNode } from "react";
import type { Verdict } from "@checkify/core";
import { backUsd, lossTone, lossUsd, noSellRoute, noSellRouteDetail, signedPct, usd, verdictLabel } from "../format.ts";

export function ExitReceipt({
  inUsd, outUsd, shownOutUsd, verdict, title, caption, size = "large", chart, approx = false, children,
}: {
  inUsd: number;
  outUsd: number | null;
  shownOutUsd?: number;
  verdict: Verdict;
  title?: string;
  caption?: string;
  size?: "large" | "small";
  chart?: ReactNode;
  approx?: boolean;
  children?: ReactNode;
}) {
  if (outUsd === null) {
    return (
      <figure className={`receipt receipt-${size} receipt-no-route verdict-${verdict}`}>
        {title && (
          <figcaption className="receipt-head">
            <span className="receipt-title">{title}</span>
            <span className="receipt-pill">{verdictLabel[verdict]}</span>
          </figcaption>
        )}
        <div className="receipt-amounts">
          <div>
            <span className="receipt-label">You put in</span>
            <span className="receipt-value">{usd(inUsd)}</span>
          </div>
          <svg className="receipt-arrow" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div>
            <span className="receipt-label">You get back</span>
            <span className="receipt-value receipt-out receipt-no-route-text">{noSellRoute}</span>
          </div>
        </div>
        {chart}
        <p className="receipt-caption">{noSellRouteDetail}</p>
        {caption && <p className="receipt-caption">{caption}</p>}
        {children}
      </figure>
    );
  }
  const shown = shownOutUsd ?? outUsd;
  const lost = Math.max(inUsd - shown, 0);
  const keptPct = inUsd > 0 ? Math.min(Math.max((shown / inUsd) * 100, 0), 100) : 0;
  const lossPct = inUsd > 0 ? (lost / inUsd) * 100 : 0;
  const finalLossPct = inUsd > 0 ? (Math.max(inUsd - outUsd, 0) / inUsd) * 100 : 0;
  return (
    <figure className={`receipt receipt-${size} verdict-${verdict}`}>
      {title && (
        <figcaption className="receipt-head">
          <span className="receipt-title">{title}</span>
          <span className="receipt-pill">{verdictLabel[verdict]}</span>
        </figcaption>
      )}
      <div className="receipt-amounts">
        <div>
          <span className="receipt-label">You put in</span>
          <span className="receipt-value">{usd(inUsd)}</span>
        </div>
        <svg className="receipt-arrow" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div>
          <span className="receipt-label">You get back</span>
          <span className={`receipt-value receipt-out loss-${lossTone(finalLossPct)}`}>
            {approx && <span className="receipt-approx">≈</span>}
            {backUsd(shown, inUsd)}
          </span>
        </div>
      </div>
      {chart ?? <div
        className="receipt-bar"
        role="img"
        aria-label={`Selling right away returns ${backUsd(outUsd, inUsd)} of ${usd(inUsd)}, a loss of ${lossUsd(inUsd, outUsd)} (${signedPct(-finalLossPct)}).`}
      >
        <span className="receipt-kept" style={{ transform: `scaleX(${keptPct / 100})` }} />
        <span className="receipt-lost" style={{ left: `${keptPct}%` }} />
      </div>}
      <p className="receipt-foot">
        <span>
          Round-trip cost <strong className="receipt-loss">{lossUsd(inUsd, shown)}</strong>
        </span>
        <span className={`receipt-pct loss-text-${lossTone(lossPct)}`}>{signedPct(-lossPct)}</span>
      </p>
      {caption && <p className="receipt-caption">{caption}</p>}
      {children}
    </figure>
  );
}
