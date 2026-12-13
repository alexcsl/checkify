import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SampleTrade } from "../api.ts";
import { shortAddress, usdCompact } from "../format.ts";

interface WalletVolume {
  wallet: string;
  buy: number;
  sell: number;
  total: number;
  both: boolean;
}

const TOP = 12;
const ROW = 28;
const BAR = 16;
const LABEL_W = 92;
const VALUE_W = 64;

function aggregate(trades: SampleTrade[]) {
  const byWallet = new Map<string, WalletVolume>();
  let sampleTotal = 0;
  for (const t of trades) {
    const w = byWallet.get(t.wallet) ?? { wallet: t.wallet, buy: 0, sell: 0, total: 0, both: false };
    if (t.kind === "buy") w.buy += t.volumeUsd;
    else w.sell += t.volumeUsd;
    w.total += t.volumeUsd;
    sampleTotal += t.volumeUsd;
    byWallet.set(t.wallet, w);
  }
  const all = [...byWallet.values()];
  for (const w of all) w.both = w.buy > 0 && w.sell > 0;
  const top = all.sort((a, b) => b.total - a.total).slice(0, TOP);
  return { top, sampleTotal };
}

export function useWidth<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [active]);
  return [ref, width] as const;
}

export function WalletChart({ trades }: { trades: SampleTrade[] | null }) {
  const data = useMemo(() => (trades && trades.length > 0 ? aggregate(trades) : null), [trades]);
  const [ref, width] = useWidth<HTMLDivElement>(data !== null && data.sampleTotal > 0);

  if (!data) {
    return (
      <section className="wallets" aria-labelledby="wallets-title">
        <h2 id="wallets-title" className="section-title">Who trades it</h2>
        <p className="section-note">No trade sample was returned for this token, so the wallet chart is empty.</p>
      </section>
    );
  }
  if (data.sampleTotal <= 0) return null;

  const { top, sampleTotal } = data;
  const max = Math.max(...top.map((w) => w.total));
  const barArea = Math.max(width - LABEL_W - VALUE_W, 80);
  const scale = (v: number) => (v / max) * barArea;
  const height = top.length * ROW;
  const bothCount = top.filter((w) => w.both).length;
  const topShare = (top.reduce((s, w) => s + w.total, 0) / sampleTotal) * 100;

  return (
    <section className="wallets" aria-labelledby="wallets-title">
      <h2 id="wallets-title" className="section-title">Who trades it</h2>
      <p className="section-note">
        The {top.length} largest wallets in the sample made {topShare.toFixed(1)}% of its volume. {bothCount} of them both
        bought and sold, which is what wash trading looks like, and also what arbitrage bots look like.
      </p>
      <ul className="legend" aria-label="Legend">
        <li><span className="key key-both-buy" />Bought, in a wallet that also sold</li>
        <li><span className="key key-both-sell" />Sold, in a wallet that also bought</li>
        <li><span className="key key-one" />One side only</li>
      </ul>
      <div className="chart" ref={ref}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby="wallets-title" aria-describedby="wallets-table">
          {top.map((w, i) => {
            const y = i * ROW;
            const bw = scale(w.buy);
            const sw = scale(w.sell);
            return (
              <g key={w.wallet} transform={`translate(0 ${y})`} className={w.both ? "row-both" : "row-one"}>
                <text x={0} y={ROW / 2} dy="0.35em" className="chart-label">{shortAddress(w.wallet)}</text>
                <rect x={LABEL_W} y={(ROW - BAR) / 2} width={Math.max(bw, w.buy > 0 ? 1 : 0)} height={BAR} className="bar-buy" />
                <rect x={LABEL_W + bw} y={(ROW - BAR) / 2} width={Math.max(sw, w.sell > 0 ? 1 : 0)} height={BAR} className="bar-sell" />
                <text x={LABEL_W + bw + sw + 6} y={ROW / 2} dy="0.35em" className="chart-value">{usdCompact(w.total)}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="sr-only" id="wallets-table">
      <table>
        <caption>Top wallets by sampled volume</caption>
        <thead>
          <tr><th scope="col">Wallet</th><th scope="col">Bought</th><th scope="col">Sold</th><th scope="col">Both sides</th></tr>
        </thead>
        <tbody>
          {top.map((w) => (
            <tr key={w.wallet}>
              <th scope="row">{w.wallet}</th>
              <td>{usdCompact(w.buy)}</td>
              <td>{usdCompact(w.sell)}</td>
              <td>{w.both ? "Yes" : "No"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}
