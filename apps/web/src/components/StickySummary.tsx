import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Verdict } from "@checkify/core";
import { usd, verdictLabel } from "../format.ts";

interface Props {
  target: RefObject<HTMLElement | null>;
  symbol: string;
  verdict: Verdict;
  inUsd: number | null;
  outUsd: number | null;
  safeText: string | null;
}

/** A thin bar that keeps the verdict and the exit in view once the result header scrolls away. */
export function StickySummary({ target, symbol, verdict, inUsd, outUsd, safeText }: Props) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = target.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setShown(!entry!.isIntersecting && entry!.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [target]);

  return createPortal(
    <div className={`sticky-summary verdict-${verdict}${shown ? " is-shown" : ""}`} aria-hidden={!shown}>
      <div className="sticky-inner">
        <span className="sticky-symbol">{symbol}</span>
        <span className={`receipt-pill verdict-${verdict}`}>{verdictLabel[verdict]}</span>
        {inUsd !== null && outUsd !== null && (
          <span className="sticky-exit">
            {usd(inUsd)} <span aria-hidden="true">→</span> <strong>{usd(outUsd)}</strong>
          </span>
        )}
        {safeText && <span className="sticky-safe">Safe size {safeText}</span>}
        <button type="button" className="sticky-top" tabIndex={shown ? 0 : -1} onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
          New check
        </button>
      </div>
    </div>,
    document.body,
  );
}
