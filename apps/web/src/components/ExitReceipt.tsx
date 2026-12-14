import type { ReactNode } from "react";
import type { Verdict } from "@checkify/core";
import { exitFigures, lossSentence, noSellRoute, noSellRouteDetail, usd, verdictLabel } from "../format.ts";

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
  const f = exitFigures(inUsd, shown);
  const final = exitFigures(inUsd, outUsd);
  const keptPct = inUsd > 0 ? Math.min(Math.max((shown / inUsd) * 100, 0), 100) : 0;
  const lostPct = f.lostCents > 0 ? Math.max(100 - keptPct, 0.6) : 0;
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
          <span className="receipt-value">{f.inText}</span>
        </div>
        <svg className="receipt-arrow" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div>
          <span className="receipt-label">You get back</span>
          <span className="receipt-value receipt-out">
            {approx && <span className="receipt-approx">≈</span>}
            {f.backText}
          </span>
        </div>
      </div>
      <div
        className="receipt-bar"
        role="img"
        aria-label={`Selling right away returns ${final.backText} of ${final.inText}, ${lossSentence(final)}.`}
      >
        <span className="receipt-kept" style={{ width: `${100 - lostPct}%` }} />
        {lostPct > 0 && <span className="receipt-lost" style={{ width: `${lostPct}%` }} />}
      </div>
      <p className="receipt-foot">
        <span className={`receipt-pct loss-text-${f.tone}`}>{f.pctText}</span>
        {f.lostCents > 0 ? <>, you lose <strong className="receipt-loss">{f.lostText}</strong></> : ", nothing lost"}
      </p>
      {chart}
      {caption && <p className="receipt-caption">{caption}</p>}
      {children}
    </figure>
  );
}
