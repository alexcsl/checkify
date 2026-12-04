import type { MouseEvent } from "react";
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
      {items.map((item) => {
        const symbol = tokenSymbol(item.symbol, item.mint);
        const onClick = onPick
          ? (e: MouseEvent<HTMLAnchorElement>) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onPick(item);
            }
          : undefined;
        return (
          <li key={item.mint} className={`board-card verdict-${item.verdict}`}>
            <a className="board-link" href={checkHref(item.mint, item.sizeUsd)} onClick={onClick}>
              <span className="board-head">
                <span className="board-symbol">{symbol}</span>
                {item.rwaAssetType && <span className="board-tag">Tokenized {item.rwaAssetType}</span>}
                <span className="board-time">
                  <time dateTime={item.checkedAt}>{timeAgo(item.checkedAt)}</time>
                </span>
              </span>
              {item.name && !compact && <span className="board-name">{item.name}</span>}
              <span className="board-verdict">{verdictLabel[item.verdict]}</span>
              <span className="board-exit">
                {item.exitLossPct === null || item.exitOutUsd === null ? (
                  "No exit quote"
                ) : (
                  <>
                    {usd(item.sizeUsd)} in, {usd(item.exitOutUsd)} back <strong>({signedPct(-item.exitLossPct)})</strong>
                  </>
                )}
              </span>
              {item.reason && !compact && <span className="board-reason">{item.reason}</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
