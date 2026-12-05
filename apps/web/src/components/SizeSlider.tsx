import { useId, useMemo, useState } from "react";
import { defaultPolicy, safeExitSize, type RoundTrip } from "@checkify/core";
import type { BoardItem } from "../api.ts";
import { checkHref } from "./BoardList.tsx";
import { backUsd, signedPct, tokenSymbol, usd, verdictLabel } from "../format.ts";

type Point = { inUsd: number; lossPct: number; outUsd?: number };
type Curved = BoardItem & { curve: Point[] };

const band = defaultPolicy.exitLossPct1x;

/** The board token whose loss changes most across its three quoted sizes: the clearest demo of size mattering. */
export function pickSliderToken(items: BoardItem[]): Curved | null {
  const curved = items.filter((i): i is Curved => (i.curve?.length ?? 0) >= 2);
  const spread = (i: Curved) => i.curve[i.curve.length - 1]!.lossPct - i.curve[0]!.lossPct;
  const crossing = curved.filter((i) => i.curve[0]!.lossPct <= band.pass && i.curve[i.curve.length - 1]!.lossPct > band.pass);
  return [...(crossing.length ? crossing : curved)].sort((a, b) => spread(b) - spread(a))[0] ?? null;
}

function lossAt(curve: Point[], x: number): number {
  if (x <= curve[0]!.inUsd) return curve[0]!.lossPct;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]!;
    const b = curve[i]!;
    if (x <= b.inUsd) return a.lossPct + ((x - a.inUsd) / (b.inUsd - a.inUsd)) * (b.lossPct - a.lossPct);
  }
  return curve[curve.length - 1]!.lossPct;
}

const zone = (loss: number) => (loss <= band.pass ? "pass" : loss <= band.fail ? "caution" : "fail");

export function SizeSlider({ item }: { item: Curved }) {
  const id = useId();
  const min = item.curve[0]!.inUsd;
  const max = item.curve[item.curve.length - 1]!.inUsd;
  const [t, setT] = useState(() => (item.sizeUsd - min) / (max - min));
  const x = Math.round((min + (max - min) * t) / 10) * 10;
  const quoted = item.curve.find((p) => p.inUsd === x);
  const quotedOut = quoted ? quoted.outUsd ?? (quoted.inUsd === item.sizeUsd ? item.exitOutUsd : null) ?? null : null;
  const loss = quotedOut !== null ? Math.max((1 - quotedOut / x) * 100, 0) : Math.max(lossAt(item.curve, x), 0);
  const back = quotedOut ?? x * (1 - loss / 100);
  const kept = Math.min(Math.max(100 - loss, 0), 100);
  const safe = useMemo(() => safeExitSize(item.curve as RoundTrip[], band.pass), [item]);
  const safePos = safe?.kind === "estimate" ? ((safe.usd - min) / (max - min)) * 100 : null;
  const symbol = tokenSymbol(item.symbol, item.mint);

  return (
    <figure className={`slider-card zone-${zone(loss)}`}>
      <figcaption className="slider-head">
        <span>
          <span className="slider-title">{symbol}</span>
          <span className="slider-sub">Quoted at {item.curve.map((p) => usd(p.inUsd)).join(", ")}</span>
        </span>
        <span className={`receipt-pill verdict-${item.verdict}`}>{verdictLabel[item.verdict]}</span>
      </figcaption>

      <p className="slider-amounts" aria-live="polite">
        <span>{usd(x)}</span>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="slider-out">{backUsd(back, x)}</span>
        <span className="slider-pct">{signedPct(-loss)}</span>
      </p>
      <div className="receipt-bar slider-bar" aria-hidden="true">
        <span className="slider-kept" style={{ width: `${kept}%` }} />
      </div>

      <label className="sr-only" htmlFor={id}>Trade size in dollars</label>
      <div className="slider-track">
        <input
          id={id}
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={t}
          onChange={(e) => setT(Number(e.target.value))}
          aria-valuetext={`${usd(x)} in, ${backUsd(back, x)} back`}
        />
        {safePos !== null && (
          <span className="slider-safe" style={{ left: `${safePos}%` }} aria-hidden="true">
            <span>5% line</span>
          </span>
        )}
      </div>
      <p className="slider-scale" aria-hidden="true">
        <span>{usd(min)}</span>
        <span>{usd(max)}</span>
      </p>

      <p className="slider-note">
        {safe?.kind === "estimate"
          ? `Up to about ${usd(Math.floor(safe.usd / 10) * 10)} you lose 5% or less. Past that, every extra dollar costs more to get out.`
          : safe?.kind === "above"
            ? `Even at ${usd(max)} the round trip loses under 5%. This market can take the size.`
            : `Even ${usd(min)} loses more than 5% on the way out.`}{" "}
        <a href={checkHref(item.mint, item.sizeUsd)}>See the full check</a>
      </p>
    </figure>
  );
}
