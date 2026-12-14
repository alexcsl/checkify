import { defaultPolicy as p } from "@checkify/core";
import { usd } from "../format.ts";

const SIZE = 500;
const reserveNeeded = Math.max(p.minReserveUsd, p.minReserveSizeMultiple * SIZE);
const rulesDate = new Date(`${p.version}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const checks: { name: string; measures: string; pass: string; fail: string; source: string }[] = [
  {
    name: "Exit test",
    measures: "Buy, then sell straight back",
    pass: `Lose ${p.exitLossPct1x.pass}% or less, ${p.exitLossPct3x}% or less at 3x`,
    fail: `Lose over ${p.exitLossPct1x.fail}%, or flagged honeypot`,
    source: "Jupiter quotes; CoinGecko /tokens/{address}/info for the honeypot flag",
  },
  {
    name: "Liquidity and age",
    measures: "Money in the pools, pool age",
    pass: `${usd(reserveNeeded)} or more, ${p.minAgeHours}h or older`,
    fail: `Under ${usd(p.failReserveSizeMultiple * SIZE)}`,
    source: "CoinGecko /tokens/{address}/pools",
  },
  {
    name: "Volume against liquidity",
    measures: "24h volume over pool size",
    pass: `${p.turnoverRatio.pass}x or less`,
    fail: `Over ${p.turnoverRatio.fail}x`,
    source: "CoinGecko /tokens/{address}/pools",
  },
  {
    name: "Round-trip wallets",
    measures: "Volume from wallets looping in one pool",
    pass: `${p.roundTripVolumePct.pass}% or less`,
    fail: `Over ${p.roundTripVolumePct.fail}%`,
    source: "CoinGecko /pools/{pool}/trades",
  },
  {
    name: "Trade-size uniformity",
    measures: "Trades in one size bucket",
    pass: `${p.sizeClusterPct.pass}% or less`,
    fail: `Over ${p.sizeClusterPct.fail}%`,
    source: "CoinGecko /pools/{pool}/trades",
  },
  {
    name: "Price gap between pools",
    measures: "Price spread across pools",
    pass: `${p.poolDivergencePct.pass}% or less`,
    fail: `Over ${p.poolDivergencePct.fail}%`,
    source: "CoinGecko /tokens/{address}/pools",
  },
  {
    name: "Holder concentration",
    measures: "Supply held by the top 10",
    pass: `${p.holderTop10Pct.pass}% or less`,
    fail: `Over ${p.holderTop10Pct.fail}%`,
    source: "CoinGecko /tokens/{address}/top_holders; Solana RPC to drop pool accounts",
  },
  {
    name: "Mint and freeze",
    measures: "What the issuer can still do",
    pass: "Both revoked",
    fail: "Freeze active, or transfers blocked",
    source: "Solana RPC getAccountInfo; CoinGecko /rwas/list for tokenized assets",
  },
  {
    name: "Sample size",
    measures: "Recent trades and wallets",
    pass: `${p.minTrades}+ trades, ${p.minWallets}+ wallets, ${p.minSpanMinutes / 60}h+`,
    fail: "Less: Not verified",
    source: "CoinGecko /pools/{pool}/trades",
  },
];

export function HowPage() {
  return (
    <article className="pg how" aria-labelledby="how-title">
      <header className="pg-head">
        <h1 id="how-title">How it works</h1>
        <p>Charts show past trades. We test what you'd get selling now.</p>
      </header>

      <p className="pg-body">
        The checks run on pools, trades, holders, token info and tokenized-asset lists from CoinGecko's onchain API. Buy and
        sell quotes come from Jupiter, and mint settings from Solana RPC.
      </p>

      <section className="pg-section" aria-labelledby="how-exit">
        <h2 id="how-exit">The exit test</h2>
        <RoundTrip />
        <p className="pg-body">
          We quote a buy on Jupiter, then sell those exact tokens back. The gap is your cost: price impact, fees and spread.
          We repeat at half and triple your size. A quote is not a fill, so swaps are quoted again before you sign.
        </p>
      </section>

      <section className="pg-section" aria-labelledby="how-checks">
        <h2 id="how-checks">The checks</h2>
        <p className="pg-body">
          Each check has a limit and a source. The worst one sets the verdict, and missing data never passes. Limits shown
          for a {usd(SIZE)} trade. Rules updated {rulesDate}.
        </p>
        <div className="pg-table-wrap">
          <table className="pg-table pg-checks">
            <caption className="sr-only">Deciding checks and their limits</caption>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col" className="is-pass">Pass</th>
                <th scope="col" className="is-fail">Fail</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.name}>
                  <th scope="row">
                    {c.name}
                    <span>{c.measures}</span>
                  </th>
                  <td className="is-pass" data-label="Pass">{c.pass}</td>
                  <td className="is-fail" data-label="Fail">{c.fail}</td>
                  <td className="is-source" data-label="Source">{c.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="pg-note">Between the two limits a check reads Caution.</p>
      </section>

      <section className="pg-section" aria-labelledby="how-context">
        <h2 id="how-context">Why volume concentration does not decide</h2>
        <p className="pg-body">
          Wash traders fake volume by trading with themselves. Honest bots on BONK, JUP and WIF look similar. So we count only
          wallets looping in one pool and ending flat. Healthy tokens score under 4%. Volume concentration and launch bundles
          are shown for context only.
        </p>
      </section>

    </article>
  );
}

/** Buy quote, sell quote, and the gap between them, drawn to scale for one example. */
function RoundTrip() {
  return (
    <figure className="pg-trip">
      <ol className="pg-trip-steps">
        <li>
          <span className="pg-trip-label">You put in</span>
          <strong>$500</strong>
        </li>
        <li className="pg-trip-arrow" aria-hidden="true">
          <span>Buy quote</span>
        </li>
        <li>
          <span className="pg-trip-label">You'd get</span>
          <strong>1.2M tokens</strong>
        </li>
        <li className="pg-trip-arrow" aria-hidden="true">
          <span>Sell quote</span>
        </li>
        <li>
          <span className="pg-trip-label">You get back</span>
          <strong className="is-back">$460</strong>
        </li>
      </ol>
      <div className="pg-trip-bars" aria-hidden="true">
        <span className="pg-trip-key">In</span>
        <span className="pg-trip-track"><span className="pg-trip-fill" style={{ width: "100%" }} /></span>
        <span className="pg-trip-key">Back</span>
        <span className="pg-trip-track is-gap"><span className="pg-trip-fill is-back" style={{ width: "92%" }} /></span>
      </div>
      <figcaption>Example. The $40 gap is what leaving costs at this size: 8%, a Caution.</figcaption>
    </figure>
  );
}
