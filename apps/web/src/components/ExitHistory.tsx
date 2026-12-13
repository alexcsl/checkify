import { useEffect, useMemo, useState, type PointerEvent } from "react";
import { defaultPolicy } from "@checkify/core";
import { getHistory, type HistoryPoint } from "../api.ts";
import { backUsd, signedPct, usd, utcStamp, verdictLabel } from "../format.ts";
import { useWidth } from "./WalletChart.tsx";

const band = defaultPolicy.exitLossPct1x;
const H = 200;
const PAD = { top: 12, right: 12, bottom: 26, left: 40 };

type Quoted = HistoryPoint & { exitLossPct: number; exitOutUsd: number };

function pickSeries(points: HistoryPoint[], sizeUsd: number): { size: number; series: Quoted[] } {
  const quoted = points.filter((p): p is Quoted => p.exitLossPct !== null && p.exitOutUsd !== null);
  const counts = new Map<number, number>();
  for (const p of quoted) counts.set(p.sizeUsd, (counts.get(p.sizeUsd) ?? 0) + 1);
  const size = (counts.get(sizeUsd) ?? 0) >= 2 ? sizeUsd : [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? sizeUsd;
  return { size, series: quoted.filter((p) => p.sizeUsd === size) };
}

function shortTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

export function ExitHistory({ mint, sizeUsd, refreshKey }: { mint: string; sizeUsd: number; refreshKey: string }) {
  const [points, setPoints] = useState<HistoryPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    setPoints(null);
    setFailed(false);
    getHistory(mint).then(
      (h) => live && setPoints(h?.points ?? []),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [mint, refreshKey, attempt]);

  const { size, series } = useMemo(() => pickSeries(points ?? [], sizeUsd), [points, sizeUsd]);
  const [plotRef, plotWidth] = useWidth<HTMLDivElement>(series.length >= 2);
  const W = Math.max(plotWidth, 240);

  if (failed) {
    return (
      <section className="history" aria-labelledby="history-title">
        <h2 id="history-title" className="section-title">Exit cost over time</h2>
        <p className="error-line" role="alert">
          Could not load the exit history.{" "}
          <button type="button" className="buy-text" onClick={() => setAttempt((a) => a + 1)}>Retry</button>
        </p>
      </section>
    );
  }

  if (points === null) {
    return (
      <section className="history" aria-labelledby="history-title" aria-busy="true">
        <h2 id="history-title" className="section-title">Exit cost over time</h2>
        <div className="skeleton history-skeleton" />
      </section>
    );
  }

  if (series.length < 2) {
    return (
      <section className="history" aria-labelledby="history-title">
        <h2 id="history-title" className="section-title">Exit cost over time</h2>
        <p className="history-empty">
          Not enough checks yet to draw a trend. Each check adds a point. Tokens on the board and tokens watched on Telegram are re-quoted
          automatically.
        </p>
      </section>
    );
  }

  const t0 = Date.parse(series[0]!.checkedAt);
  const t1 = Date.parse(series[series.length - 1]!.checkedAt);
  const maxLoss = Math.max(...series.map((p) => p.exitLossPct));
  const step = maxLoss > 40 ? 25 : 5;
  const yMax = Math.min(100, Math.max(band.fail + 5, Math.ceil(maxLoss / step) * step));
  const x = (iso: string) => PAD.left + ((Date.parse(iso) - t0) / Math.max(t1 - t0, 1)) * (W - PAD.left - PAD.right);
  const y = (loss: number) => PAD.top + (1 - Math.min(Math.max(loss, 0), yMax) / yMax) * (H - PAD.top - PAD.bottom);
  const path = series.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.checkedAt).toFixed(1)},${y(p.exitLossPct).toFixed(1)}`).join("");
  const ticks = Array.from({ length: Math.floor(yMax / step) + 1 }, (_, i) => i * step);
  const first = series[0]!;
  const last = series[series.length - 1]!;
  const change = last.exitLossPct - first.exitLossPct;
  const active = hover === null ? null : series[hover]!;

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < series.length; i++) {
      if (Math.abs(x(series[i]!.checkedAt) - px) < Math.abs(x(series[best]!.checkedAt) - px)) best = i;
    }
    setHover(best);
  }

  const trend =
    Math.abs(change) < 0.5 ? "about the same as" : change > 0 ? `${change.toFixed(1)} points worse than` : `${Math.abs(change).toFixed(1)} points better than`;

  return (
    <section className="history" aria-labelledby="history-title">
      <div className="history-head">
        <h2 id="history-title" className="section-title">Exit cost over time</h2>
        <p className="history-sub">
          Round-trip cost at {usd(size)}, {series.length} checks since {shortTime(first.checkedAt)} UTC. Now {trend} the first check.
        </p>
      </div>
      <div className="history-plot" ref={plotRef}>
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Round-trip cost at ${usd(size)} went from ${first.exitLossPct.toFixed(1)}% to ${last.exitLossPct.toFixed(1)}% over ${series.length} checks.`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          <rect className="hz hz-pass" x={PAD.left} width={W - PAD.left - PAD.right} y={y(band.pass)} height={y(0) - y(band.pass)} />
          <rect className="hz hz-caution" x={PAD.left} width={W - PAD.left - PAD.right} y={y(band.fail)} height={y(band.pass) - y(band.fail)} />
          <rect className="hz hz-fail" x={PAD.left} width={W - PAD.left - PAD.right} y={y(yMax)} height={y(band.fail) - y(yMax)} />
          {ticks.map((t) => (
            <g key={t} className="history-tick">
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">{`${t}%`}</text>
            </g>
          ))}
          <text className="history-axis" x={PAD.left + 6} y={y(yMax) + 14}>Round-trip cost</text>
          <text className="history-axis" x={PAD.left} y={H - 6}>{shortTime(first.checkedAt)}</text>
          <text className="history-axis" x={W - PAD.right} y={H - 6} textAnchor="end">{shortTime(last.checkedAt)}</text>
          <path className="history-line" d={path} />
          {series.map((p, i) => (
            <circle key={p.checkedAt} className={`history-dot${i === hover ? " is-active" : ""}`} cx={x(p.checkedAt)} cy={y(p.exitLossPct)} r={i === hover ? 5 : 3.5} />
          ))}
          {active && <line className="history-cross" x1={x(active.checkedAt)} x2={x(active.checkedAt)} y1={PAD.top} y2={H - PAD.bottom} />}
        </svg>
        {active && (
          <div
            className="history-tip"
            style={{ left: `${Math.min(Math.max((x(active.checkedAt) / W) * 100, 22), 78)}%`, top: `${(y(active.exitLossPct) / H) * 100}%` }}
            role="status"
          >
            <strong>{signedPct(-active.exitLossPct)}</strong> {usd(active.sizeUsd)} in, {backUsd(active.exitOutUsd, active.sizeUsd)} back
            <span>{active.verdict ? verdictLabel[active.verdict] : "Exit re-quote"}, {utcStamp(active.checkedAt)}</span>
          </div>
        )}
      </div>
      <details className="signal-more">
        <summary>Show as a table</summary>
        <table className="exit-table history-table">
          <caption className="sr-only">Exit cost checks for this token</caption>
          <thead>
            <tr>
              <th scope="col">Checked (UTC)</th>
              <th scope="col">You get back</th>
              <th scope="col">Change</th>
              <th scope="col">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {[...series].reverse().map((p) => (
              <tr key={p.checkedAt}>
                <th scope="row">{shortTime(p.checkedAt)}</th>
                <td>{backUsd(p.exitOutUsd, p.sizeUsd)}</td>
                <td>{signedPct(-p.exitLossPct)}</td>
                <td>{p.verdict ? verdictLabel[p.verdict] : "Re-quote only"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
