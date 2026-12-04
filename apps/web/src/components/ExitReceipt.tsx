import type { Verdict } from "@checkify/core";
import { signedPct, usd, verdictLabel } from "../format.ts";

export function ExitReceipt({
  inUsd, outUsd, verdict, title, caption, size = "large",
}: {
  inUsd: number;
  outUsd: number;
  verdict: Verdict;
  title?: string;
  caption?: string;
  size?: "large" | "small";
}) {
  const lost = Math.max(inUsd - outUsd, 0);
  const keptPct = inUsd > 0 ? Math.min(Math.max((outUsd / inUsd) * 100, 0), 100) : 0;
  const lossPct = inUsd > 0 ? (lost / inUsd) * 100 : 0;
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
          <span className="receipt-value receipt-out">{usd(outUsd)}</span>
        </div>
      </div>
      <div
        className="receipt-bar"
        role="img"
        aria-label={`Selling right away returns ${usd(outUsd)} of ${usd(inUsd)}, a loss of ${usd(lost)} (${lossPct.toFixed(1)}%).`}
      >
        <span className="receipt-kept" style={{ transform: `scaleX(${keptPct / 100})` }} />
        <span className="receipt-lost" style={{ left: `${keptPct}%` }} />
      </div>
      <p className="receipt-foot">
        <span>
          Round-trip cost <strong className="receipt-loss">{usd(lost)}</strong>
        </span>
        <span className="receipt-pct">{signedPct(-lossPct)}</span>
      </p>
      {caption && <p className="receipt-caption">{caption}</p>}
    </figure>
  );
}
