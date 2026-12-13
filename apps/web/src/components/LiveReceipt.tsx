import { useEffect, useState } from "react";
import { defaultPolicy, safeExitSize, type RoundTrip } from "@checkify/core";
import type { BoardItem } from "../api.ts";
import { plainReason, timeAgo, tokenSymbol, verdictShort } from "../format.ts";
import { checkHref } from "./BoardList.tsx";
import { ExitCurve, type CurvePoint, type CurveReading } from "./ExitCurve.tsx";
import { ExitReceipt } from "./ExitReceipt.tsx";

const CYCLE_MS = 6400;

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

function curvePoints(item: Quoted): CurvePoint[] {
  const points: CurvePoint[] = (item.curve ?? []).map((p) => ({ inUsd: p.inUsd, lossPct: p.lossPct, outUsd: p.outUsd ?? null }));
  if (!points.some((p) => Math.abs(p.inUsd - item.sizeUsd) < 0.5)) points.push({ inUsd: item.sizeUsd, lossPct: item.exitLossPct, outUsd: item.exitOutUsd });
  return points.sort((a, b) => a.inUsd - b.inUsd);
}

export function LiveReceipt({ items }: { items: Quoted[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [reading, setReading] = useState<CurveReading | null>(null);
  const item = items[index % items.length]!;
  const points = curvePoints(item);
  const safe = safeExitSize(points as RoundTrip[], defaultPolicy.exitLossPct1x.pass);
  const symbol = tokenSymbol(item.symbol, item.mint);
  const reason = plainReason(item.verdict, item.reasonSignal, item.reason);

  useEffect(() => setReading(null), [item.mint]);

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
      <div className="tray">
        <ExitReceipt
          inUsd={reading?.inUsd ?? item.sizeUsd}
          outUsd={reading?.outUsd ?? item.exitOutUsd}
          approx={reading !== null && !reading.quoted}
          verdict={item.verdict}
          title={symbol}
          chart={<ExitCurve points={points} sizeUsd={item.sizeUsd} safe={safe} label={`${symbol} trade size`} onScrub={setReading} />}
        >
          <p className={`receipt-reason verdict-${item.verdict}`}>{reason[0]!.toUpperCase() + reason.slice(1)}.</p>
          <p className="receipt-meta">
            <span>Checked {timeAgo(item.checkedAt)}. Drag the curve to change size.</span>
            <a href={checkHref(item.mint, item.sizeUsd)}>Full check</a>
          </p>
        </ExitReceipt>
      </div>
      {items.length > 1 && (
        <div className="live-tabs" role="group" aria-label="Example checks">
          {items.map((it, i) => (
            <button
              key={it.mint}
              type="button"
              className={`live-tab verdict-${it.verdict}`}
              aria-pressed={i === index % items.length}
              onClick={() => setIndex(i)}
            >
              <span className="live-tab-symbol">{tokenSymbol(it.symbol, it.mint)}</span>
              <span className="live-tab-verdict">{verdictShort[it.verdict]}</span>
            </button>
          ))}
          {!reducedMotion() && (
            <button type="button" className="live-pause" aria-label={stopped ? "Play examples" : "Pause examples"} aria-pressed={stopped} onClick={() => setStopped((s) => !s)}>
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
