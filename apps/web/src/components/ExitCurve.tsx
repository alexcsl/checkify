import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { defaultPolicy, type SafeExitSize } from "@checkify/core";
import { lossTone, roundDownSig, signedPct, usd } from "../format.ts";
import { useWidth } from "./WalletChart.tsx";

export interface CurvePoint {
  inUsd: number;
  lossPct: number | null;
  outUsd?: number | null;
}

export interface CurveReading {
  inUsd: number;
  outUsd: number;
  lossPct: number;
  quoted: boolean;
}

const LIMIT = defaultPolicy.exitLossPct1x.pass;
const TWEEN_MS = 320;
const PAD = { top: 14, right: 16, bottom: 26, left: 42 };

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function useTween(target: number[], initial: number[]): number[] {
  const [shown, setShown] = useState(initial);
  const current = useRef(initial);
  const key = target.map((v) => v.toFixed(3)).join(",");
  useEffect(() => {
    const from = current.current;
    if (from.length !== target.length || reducedMotion()) {
      current.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min((now - start) / TWEEN_MS, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = target.map((v, i) => from[i]! + (v - from[i]!) * eased);
      current.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [key]);
  return shown.length === target.length ? shown : target;
}

/** Loss at any size between quoted points, read straight off the drawn line. Null past a point with no sell route. */
export function lossAt(points: CurvePoint[], inUsd: number): { lossPct: number; quoted: boolean; outUsd?: number } | null {
  const quoted = points.filter((p): p is CurvePoint & { lossPct: number } => p.lossPct !== null);
  if (quoted.length === 0) return null;
  const exact = quoted.find((p) => Math.abs(p.inUsd - inUsd) < 0.5);
  if (exact) return { lossPct: exact.lossPct, quoted: true, ...(exact.outUsd != null ? { outUsd: exact.outUsd } : {}) };
  const blocked = points.find((p) => p.lossPct === null && p.inUsd <= inUsd);
  if (blocked) return null;
  if (inUsd <= quoted[0]!.inUsd) return { lossPct: quoted[0]!.lossPct, quoted: false };
  for (let i = 1; i < quoted.length; i++) {
    const a = quoted[i - 1]!;
    const b = quoted[i]!;
    if (inUsd <= b.inUsd) return { lossPct: a.lossPct + ((inUsd - a.inUsd) / (b.inUsd - a.inUsd)) * (b.lossPct - a.lossPct), quoted: false };
  }
  return null;
}

function stepFor(range: number): number {
  return range > 20_000 ? 500 : range > 4_000 ? 100 : range > 400 ? 10 : 1;
}

export function ExitCurve({
  points, sizeUsd, safe, readout = false, onScrub, label = "Trade size",
}: {
  points: CurvePoint[];
  sizeUsd: number;
  safe: SafeExitSize | null;
  readout?: boolean;
  onScrub?: (reading: CurveReading | null) => void;
  label?: string;
}) {
  const sorted = [...points].filter((p) => p.inUsd > 0).sort((a, b) => a.inUsd - b.inUsd);
  const [plotRef, plotWidth] = useWidth<HTMLDivElement>(sorted.length > 0);
  const [scrub, setScrub] = useState<number | null>(null);
  const fillId = `curve-fill${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const quoted = sorted.filter((p): p is { inUsd: number; lossPct: number } => p.lossPct !== null);
  const blocked = sorted.some((p) => p.lossPct === null);
  const worstBack = Math.min(100, ...quoted.map((p) => 100 - Math.max(p.lossPct, 0)));
  const floor = blocked ? Math.min(worstBack - 10, 80) : Math.min(worstBack - 5, 80);
  const yMinTarget = Math.max(0, Math.floor(floor / 10) * 10);
  const backTarget = sorted.map((p) => (p.lossPct === null ? yMinTarget : 100 - Math.max(p.lossPct, 0)));
  const [yMin, ...backs] = useTween([yMinTarget, ...backTarget], [yMinTarget, ...backTarget.map(() => 100)]);

  if (sorted.length === 0) return null;
  const W = Math.max(plotWidth, 220);
  const H = 156;
  const min = sorted[0]!.inUsd;
  const max = sorted[sorted.length - 1]!.inUsd;
  const span = Math.max(max - min, 1);
  const x = (inUsd: number) => PAD.left + ((inUsd - min) / span) * (W - PAD.left - PAD.right);
  const y = (back: number) => PAD.top + ((100 - back) / Math.max(100 - yMin!, 1)) * (H - PAD.top - PAD.bottom);
  const bottom = H - PAD.bottom;

  const drawn = sorted.map((p, i) => ({ ...p, back: backs[i]! }));
  const lastQuoted = drawn.reduce((n, p, i) => (p.lossPct !== null && drawn.slice(0, i).every((q) => q.lossPct !== null) ? i : n), -1);
  const line = drawn.slice(0, lastQuoted + 1);
  const path = line.map((p, i) => `${i ? "L" : "M"}${x(p.inUsd).toFixed(1)},${y(p.back).toFixed(1)}`).join("");
  const area = line.length > 1 ? `${path}L${x(line[line.length - 1]!.inUsd).toFixed(1)},${bottom}L${x(line[0]!.inUsd).toFixed(1)},${bottom}Z` : "";
  const cliff = lastQuoted >= 0 && lastQuoted < drawn.length - 1 ? { from: drawn[lastQuoted]!, to: drawn[lastQuoted + 1]! } : lastQuoted < 0 ? { from: null, to: drawn[0]! } : null;

  const main = lossAt(sorted, sizeUsd);
  const tone = main ? lossTone(main.lossPct) : "fail";
  const safeX = safe?.kind === "estimate" && safe.usd > min && safe.usd < max ? x(safe.usd) : null;
  const limitY = y(100 - LIMIT);
  const showLimit = yMin! < 100 - LIMIT;

  const scrubbed = scrub !== null ? lossAt(sorted, scrub) : null;
  const reading = (inUsd: number): CurveReading | null => {
    const at = lossAt(sorted, inUsd);
    return at ? { inUsd, outUsd: at.outUsd ?? inUsd * (1 - Math.max(at.lossPct, 0) / 100), lossPct: at.lossPct, quoted: at.quoted } : null;
  };
  const setAt = (inUsd: number | null) => {
    setScrub(inUsd);
    onScrub?.(inUsd === null ? null : reading(inUsd));
  };
  const snap = (raw: number) => {
    const near = sorted.find((p) => Math.abs(x(p.inUsd) - x(raw)) < 8);
    if (near) return near.inUsd;
    const step = stepFor(span);
    return Math.min(Math.max(Math.round(raw / step) * step, min), max);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    setAt(snap(min + ((px - PAD.left) / (W - PAD.left - PAD.right)) * span));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = stepFor(span) * (e.shiftKey ? 10 : 1);
    const from = scrub ?? sizeUsd;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowUp" ? from + step
        : e.key === "ArrowLeft" || e.key === "ArrowDown" ? from - step
          : e.key === "Home" ? min
            : e.key === "End" ? max
              : e.key === "Escape" ? null
                : undefined;
    if (next === undefined) return;
    e.preventDefault();
    setAt(next === null ? null : Math.min(Math.max(next, min), max));
  };

  const cursor = scrub ?? sizeUsd;
  const cursorAt = scrub !== null ? scrubbed : main;
  const valueText = (inUsd: number) => {
    const r = reading(inUsd);
    return r ? `${usd(inUsd)} in, about ${usd(r.outUsd)} back (${signedPct(-r.lossPct)})` : `${usd(inUsd)} in, no single sell route`;
  };
  const summary = `What comes back after buying and selling straight away: ${sorted
    .map((p) => `${usd(p.inUsd)} ${p.lossPct === null ? "has no single sell route" : `returns ${(100 - Math.max(p.lossPct, 0)).toFixed(1)}%`}`)
    .join(", ")}. The loss limit is ${LIMIT}%.${safe ? ` ${safe.kind === "estimate" ? `Safe up to about ${usd(roundDownSig(safe.usd))}.` : safe.kind === "above" ? `Every quoted size stays within ${LIMIT}%.` : `Even ${usd(safe.usd)} loses more than ${LIMIT}%.`}` : ""}`;

  return (
    <figure className={`curve tone-${tone}`}>
      {readout && (
        <figcaption className="curve-head" aria-hidden="true">
          <span>What comes back</span>
          <span className="curve-readout">
            {cursorAt ? (
              <>
                {usd(cursor)} <span className="curve-arrow">→</span> {cursorAt.quoted ? "" : "≈"}
                {usd(cursorAt.outUsd ?? cursor * (1 - Math.max(cursorAt.lossPct, 0) / 100))}{" "}
                <span className={`loss-text-${lossTone(cursorAt.lossPct)}`}>{signedPct(-cursorAt.lossPct)}</span>
              </>
            ) : (
              <>{usd(cursor)} <span className="curve-arrow">→</span> no route</>
            )}
          </span>
        </figcaption>
      )}
      <div
        className="curve-plot"
        ref={plotRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(cursor)}
        aria-valuetext={valueText(cursor)}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setAt(null)}
        onKeyDown={onKey}
        onBlur={() => setAt(null)}
      >
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs>
            <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line className="curve-grid" x1={PAD.left} x2={W - PAD.right} y1={y(100)} y2={y(100)} />
          <line className="curve-grid" x1={PAD.left} x2={W - PAD.right} y1={bottom} y2={bottom} />
          <text className="curve-tick" x={PAD.left - 8} y={y(100)} dy="0.32em" textAnchor="end">100%</text>
          <text className="curve-tick" x={PAD.left - 8} y={bottom} dy="0.32em" textAnchor="end">{`${Math.round(yMin!)}%`}</text>
          {showLimit && (
            <g className="curve-limit">
              <line x1={PAD.left} x2={W - PAD.right} y1={limitY} y2={limitY} />
              <text x={W - PAD.right} y={limitY - 5} textAnchor="end">{`${LIMIT}% loss limit`}</text>
            </g>
          )}
          {safeX !== null && (
            <g className="curve-safe">
              <line x1={safeX} x2={safeX} y1={limitY} y2={bottom} />
              <text x={safeX} y={bottom - 6} textAnchor={safeX > W - 90 ? "end" : "middle"} dx={safeX > W - 90 ? -4 : 0}>
                {`Safe ≈ ${usd(roundDownSig(safe!.usd))}`}
              </text>
            </g>
          )}
          {area && <path className="curve-area" d={area} fill={`url(#${fillId})`} />}
          {path && <path className="curve-line" d={path} />}
          {cliff && (
            <g className="curve-cliff">
              {cliff.from && <line x1={x(cliff.from.inUsd)} y1={y(cliff.from.back)} x2={x(cliff.to.inUsd)} y2={bottom - 4} />}
              <path d={`M${x(cliff.to.inUsd) - 4},${bottom - 8}l8,8m0,-8l-8,8`} />
              <text x={x(cliff.to.inUsd)} y={bottom - 14} textAnchor={x(cliff.to.inUsd) > W - 60 ? "end" : "middle"}>No route</text>
            </g>
          )}
          {line.map((p) => (
            <circle key={p.inUsd} className={`curve-dot${Math.abs(p.inUsd - sizeUsd) < 0.5 ? " is-yours" : ""}`} cx={x(p.inUsd)} cy={y(p.back)} r={Math.abs(p.inUsd - sizeUsd) < 0.5 ? 5 : 3} />
          ))}
          {scrub !== null && (
            <g className="curve-cursor">
              <line x1={x(scrub)} x2={x(scrub)} y1={PAD.top} y2={bottom} />
              {scrubbed && <circle cx={x(scrub)} cy={y(100 - Math.max(scrubbed.lossPct, 0))} r={4} />}
            </g>
          )}
          {sorted.map((p, i) => (
            <text
              key={p.inUsd}
              className={`curve-x${Math.abs(p.inUsd - sizeUsd) < 0.5 ? " is-yours" : ""}`}
              x={x(p.inUsd)}
              y={H - 6}
              textAnchor={i === 0 ? "start" : i === sorted.length - 1 ? "end" : "middle"}
            >
              {usd(p.inUsd)}
            </text>
          ))}
        </svg>
      </div>
      <p className="sr-only">{summary}</p>
    </figure>
  );
}
