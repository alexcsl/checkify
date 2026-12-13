import type { CSSProperties, MouseEvent } from "react";
import type { BoardItem } from "../api.ts";
import { backUsd, lossTone, noSellRoute, plainReason, shortAddress, signedPct, timeAgo, tokenSymbol, usd, verdictShort } from "../format.ts";

export function checkHref(mint: string, sizeUsd: number): string {
  return `#/?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
}

export function BoardList({
  items, compact = false, onPick,
}: { items: BoardItem[]; compact?: boolean; onPick?: (item: BoardItem) => void }) {
  const symbolCount = new Map<string, number>();
  for (const item of items) {
    const key = tokenSymbol(item.symbol, item.mint).toLowerCase();
    symbolCount.set(key, (symbolCount.get(key) ?? 0) + 1);
  }
  return (
    <ul className={`board-list${compact ? " is-compact" : ""}`}>
      {items.map((item, i) => {
        const symbol = tokenSymbol(item.symbol, item.mint);
        const duplicate = item.symbol !== null && (symbolCount.get(symbol.toLowerCase()) ?? 0) > 1;
        const name = item.name && item.name.toLowerCase() !== symbol.toLowerCase() ? item.name : null;
        const subtitle = name ? (duplicate ? `${name} · ${shortAddress(item.mint)}` : name) : shortAddress(item.mint);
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
                {duplicate && compact && <span className="board-mint">{shortAddress(item.mint)}</span>}
                {item.rwaAssetType && <span className="board-tag">Tokenized {item.rwaAssetType}</span>}
                <time className="board-time" dateTime={item.checkedAt}>Checked {timeAgo(item.checkedAt)}</time>
              </span>
              {!compact && <span className="board-name">{subtitle}</span>}
              {quoted ? (
                <span className="board-amounts">
                  <span className="board-in">{usd(item.sizeUsd)}</span>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className={`board-out loss-${lossTone(item.exitLossPct!)}`}>{backUsd(item.exitOutUsd!, item.sizeUsd)}</span>
                  <span className={`board-pct loss-${lossTone(item.exitLossPct!)}`}>{signedPct(-item.exitLossPct!)}</span>
                </span>
              ) : (
                <span className="board-amounts is-empty">{item.exitSellLimit === "exceeds_depth" ? noSellRoute : "No exit quote"}</span>
              )}
              <span className={`board-bar${quoted ? "" : " is-empty"}`} aria-hidden="true">
                {quoted && <span className="board-kept" style={{ width: `${kept}%` }} />}
              </span>
              <span className="board-verdict">
                <strong>{verdictShort[item.verdict]}:</strong> {plainReason(item.verdict, item.reasonSignal, item.reason)}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
