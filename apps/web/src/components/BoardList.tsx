import type { CSSProperties, MouseEvent } from "react";
import type { BoardItem } from "../api.ts";
import { signedPct, timeAgo, tokenSymbol, usd, verdictLabel } from "../format.ts";

export function checkHref(mint: string, sizeUsd: number): string {
  return `#/?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
}

export function BoardList({
  items, compact = false, onPick,
}: { items: BoardItem[]; compact?: boolean; onPick?: (item: BoardItem) => void }) {
  return (
    <ul className={`board-list${compact ? " is-compact" : ""}`}>
      {items.map((item, i) => {
        const symbol = tokenSymbol(item.symbol, item.mint);
        const quoted = item.exitLossPct !== null && item.exitOutUsd !== null;
        const kept = quoted ? Math.min(Math.max(item.exitOutUsd! / item.sizeUsd, 0), 1) * 100 : 0;
        const onClick = onPick
          ? (e: MouseEvent<HTMLAnchorElement>) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onPick(item);
            }
          : undefined;
        return (
          <li key={item.mint} className={`board-card verdict-${item.verdict}`} style={{ "--i": i } as CSSProperties}>
            <a className="board-link" href={checkHref(item.mint, item.sizeUsd)} onClick={onClick}>
              <span className="board-head">
                <span className="board-symbol">{symbol}</span>
                {item.rwaAssetType && <span className="board-tag">Tokenized {item.rwaAssetType}</span>}
                <span className="board-pill">{verdictLabel[item.verdict]}</span>
              </span>
              {item.name && !compact && <span className="board-name">{item.name}</span>}
              {quoted ? (
                <span className="board-amounts">
                  <span className="board-in">{usd(item.sizeUsd)}</span>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="board-out">{usd(item.exitOutUsd!)}</span>
                  <span className="board-pct">{signedPct(-item.exitLossPct!)}</span>
                </span>
              ) : (
                <span className="board-amounts is-empty">No exit quote</span>
              )}
              <span className={`board-bar${quoted ? "" : " is-empty"}`} aria-hidden="true">
                {quoted && <span className="board-kept" style={{ width: `${kept}%` }} />}
              </span>
              <span className="board-foot">
                {item.reason && !compact ? <span className="board-reason">{item.reason}</span> : <span />}
                <time className="board-time" dateTime={item.checkedAt}>{timeAgo(item.checkedAt)}</time>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
