import { useEffect, useRef, useState } from "react";
import type { BoardItem } from "../api.ts";
import { timeAgo, tokenSymbol } from "../format.ts";
import { ExitReceipt } from "./ExitReceipt.tsx";

const CYCLE_MS = 5600;
const COUNT_MS = 1100;

type Quoted = BoardItem & { exitOutUsd: number; exitLossPct: number };

const FRESH_MS = 2 * 60 * 60 * 1000;

function isShowcaseEligible(i: BoardItem): boolean {
  if (i.confidence !== "low") return true;
  return i.verdict === "fails" && i.exitLossPct !== null && i.exitLossPct >= 10 && i.exitLossPct <= 90;
}

/** Confident, quoted board items (plus real failing traps with 10-90% exit loss), preferring the last two hours. */
export function showcaseItems(items: BoardItem[], nowMs = Date.now()): BoardItem[] {
  const eligible = items.filter(isShowcaseEligible);
  const fresh = eligible.filter((i) => nowMs - Date.parse(i.checkedAt) <= FRESH_MS);
  return fresh.length ? fresh : eligible;
}

/** Up to three real checks that tell the story by contrast: the worst exit, a clean one, and one in between. */
export function pickShowcase(items: BoardItem[]): Quoted[] {
  const allQuoted = items.filter(isShowcaseEligible).filter((i): i is Quoted => i.exitLossPct !== null && i.exitOutUsd !== null);
  const quoted = showcaseItems(items).filter((i): i is Quoted => i.exitLossPct !== null && i.exitOutUsd !== null);
  const pickFail = (list: Quoted[]) => {
    const fails = list.filter((i) => i.verdict === "fails").sort((a, b) => b.exitLossPct - a.exitLossPct);
    return fails.find((i) => i.exitLossPct >= 10 && i.exitLossPct <= 90) ?? fails.find((i) => i.exitLossPct < 90) ?? fails[0];
  };
  const worst = pickFail(quoted) ?? pickFail(allQuoted);
  const clean = [...quoted].filter((i) => i.verdict === "holds").sort((a, b) => a.exitLossPct - b.exitLossPct)[0];
  const middle = quoted.find((i) => i.verdict === "caution");
  const picks = [worst, clean, middle].filter((p): p is Quoted => Boolean(p));
  return picks.length ? picks : [...quoted].sort((a, b) => b.exitLossPct - a.exitLossPct).slice(0, 1);
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function LiveReceipt({ items }: { items: Quoted[] }) {
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [stopped, setStopped] = useState(false);
  const frame = useRef(0);
  const item = items[index % items.length]!;

  useEffect(() => {
    if (reducedMotion()) {
      setShown(item.exitOutUsd);
      return;
    }
    const from = item.sizeUsd;
    const to = item.exitOutUsd;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min((now - start) / COUNT_MS, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(from + (to - from) * eased);
      if (t < 1) frame.current = requestAnimationFrame(tick);
    };
    setShown(from);
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [item]);

  useEffect(() => {
    if (items.length < 2 || paused || stopped || reducedMotion()) return;
    const id = window.setTimeout(() => setIndex((i) => (i + 1) % items.length), CYCLE_MS);
    return () => window.clearTimeout(id);
  }, [index, items.length, paused, stopped]);

  return (
    <div
      className="live-receipt"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <a key={item.mint} className="hero-example" href={`#/?mint=${encodeURIComponent(item.mint)}&size=${item.sizeUsd}`}>
        <ExitReceipt
          inUsd={item.sizeUsd}
          outUsd={item.exitOutUsd}
          shownOutUsd={shown ?? item.exitOutUsd}
          verdict={item.verdict}
          title={tokenSymbol(item.symbol, item.mint)}
          caption={`Checked ${timeAgo(item.checkedAt)}. A price chart would not show this cost.`}
        />
      </a>
      {items.length > 1 && (
        <div className="live-dots" role="group" aria-label="Example checks">
          {items.map((it, i) => (
            <button
              key={it.mint}
              type="button"
              aria-label={`Show ${tokenSymbol(it.symbol, it.mint)}`}
              aria-pressed={i === index % items.length}
              onClick={() => setIndex(i)}
            />
          ))}
          {!reducedMotion() && (
            <button type="button" className="live-pause" aria-label="Pause examples" aria-pressed={stopped} onClick={() => setStopped((s) => !s)}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                {stopped ? <path d="M5 3.5v9l7-4.5z" fill="currentColor" /> : <path d="M4.5 3h2.5v10H4.5zM9 3h2.5v10H9z" fill="currentColor" />}
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
