import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Verdict } from "@checkify/core";
import { backUsd, noSellRoute, usd, verdictLabel } from "../format.ts";

interface Props {
  target: RefObject<HTMLElement | null>;
  symbol: string;
  verdict: Verdict;
  inUsd: number | null;
  outUsd: number | null;
  noRoute?: boolean;
  safeText: string | null;
  buyLabel?: string | null;
  onBuy?: () => void;
  onNewCheck: () => void;
}

/** A thin bar that keeps the verdict and the exit in view once the result header scrolls away. */
export function StickySummary({ target, symbol, verdict, inUsd, outUsd, noRoute = false, safeText, buyLabel, onBuy, onNewCheck }: Props) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = target.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setShown(!entry!.isIntersecting && entry!.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [target]);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-summary", shown);
    return () => document.documentElement.removeAttribute("data-summary");
  }, [shown]);

  return createPortal(
    <div className={`sticky-summary verdict-${verdict}${shown ? " is-shown" : ""}`} inert={!shown}>
      <div className="sticky-inner">
        <span className="sticky-symbol">{symbol}</span>
        <span className={`receipt-pill verdict-${verdict}`}>{verdictLabel[verdict]}</span>
        {inUsd !== null && outUsd !== null && (
          <span className="sticky-exit">
            {usd(inUsd)} <span aria-hidden="true">→</span> <strong>{backUsd(outUsd, inUsd)}</strong>
          </span>
        )}
        {inUsd !== null && outUsd === null && noRoute && (
          <span className="sticky-exit">
            {usd(inUsd)} <span aria-hidden="true">→</span> <strong>{noSellRoute}</strong>
          </span>
        )}
        {safeText && <span className="sticky-safe">Safe size: {safeText}</span>}
        {buyLabel && onBuy && (
          <button type="button" className="sticky-buy" onClick={onBuy}>
            {buyLabel}
          </button>
        )}
        <button type="button" className="sticky-top" onClick={onNewCheck}>
          New check
        </button>
      </div>
    </div>,
    document.body,
  );
}
