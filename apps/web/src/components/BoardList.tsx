import type { CSSProperties, MouseEvent } from "react";
import type { BoardItem } from "../api.ts";
import { backUsd, lossTone, noSellRoute, plainReason, shortAddress, signedPct, timeAgo, tokenSymbol, unshowable, usd, verdictShort } from "../format.ts";

export function checkHref(mint: string, sizeUsd: number): string {
  return `#/?mint=${encodeURIComponent(mint)}&size=${sizeUsd}`;
}

export type BoardEntry = { item: BoardItem; clones: number };

/** One entry per symbol: the newest check stands for the group, kept where the group first appears. */
export function collapseClones(items: BoardItem[]): BoardEntry[] {
  const groups = new Map<string, BoardEntry>();
  const entries: BoardEntry[] = [];
  for (const item of items) {
    const key = item.symbol ? tokenSymbol(item.symbol, item.mint).normalize("NFC").toLowerCase() : `mint:${item.mint}`;
    const group = groups.get(key);
    if (!group) {
      const entry = { item, clones: 0 };
      groups.set(key, entry);
      entries.push(entry);
      continue;
    }
    group.clones += 1;
    if (Date.parse(item.checkedAt) > Date.parse(group.item.checkedAt)) group.item = item;
  }
  return entries;
}

/** Past this loss the kept-versus-lost bar says something the percent alone does not. */
const BAR_FROM_PCT = 5;

export function BoardList({
  items, compact = false, onPick, limit,
}: { items: BoardItem[]; compact?: boolean; onPick?: (item: BoardItem) => void; limit?: number }) {
  const entries = collapseClones(items).slice(0, limit);
  return (
    <ul className={`board-list${compact ? " is-compact" : ""}`}>
      {entries.map(({ item, clones }, i) => {
        const hidden = unshowable(item);
        const symbol = hidden ? "Name hidden" : tokenSymbol(item.symbol, item.mint);
        const name = !hidden && item.name && item.name.toLowerCase() !== symbol.toLowerCase() ? item.name : null;
        const quoted = item.exitLossPct !== null && item.exitOutUsd !== null;
        const tone = quoted ? lossTone(item.exitLossPct!) : null;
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
                <span className={`board-symbol${hidden ? " is-hidden" : ""}`}>{symbol}</span>
                {item.rwaAssetType && <span className="board-kind">Tokenized {item.rwaAssetType}</span>}
              </span>
              {(!compact || hidden) && <span className="board-name">{name ?? shortAddress(item.mint)}</span>}
              {quoted ? (
                <span className="board-amounts">
                  <span className="board-in">{usd(item.sizeUsd)}</span>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="board-out">{backUsd(item.exitOutUsd!, item.sizeUsd)}</span>
                  <span className={`board-pct is-${tone}`}>{signedPct(-item.exitLossPct!)}</span>
                </span>
              ) : (
                <span className="board-amounts is-empty">{item.exitSellLimit === "exceeds_depth" ? noSellRoute : "No exit quote"}</span>
              )}
              {quoted && item.exitLossPct! > BAR_FROM_PCT && (
                <span className="board-bar" aria-hidden="true">
                  <span className="board-kept" style={{ width: `${kept}%` }} />
                </span>
              )}
              <span className="board-verdict">
                <strong>{verdictShort[item.verdict]}</strong>
                <time className="board-age" dateTime={item.checkedAt}>, {timeAgo(item.checkedAt)}.</time>{" "}
                {capitalize(plainReason(item.verdict, item.reasonSignal, item.reason))}.
              </span>
              {clones > 0 && (
                <span className="board-clones">
                  {clones + 1} tokens use this name
                </span>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
