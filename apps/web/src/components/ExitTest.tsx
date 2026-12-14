import type { RoundTrip } from "@checkify/core";
import { backUsd, isQuoted, lossTone, noSellRoute, noSellRouteDetail, signedPct, thresholdSentence, usd, utcStamp } from "../format.ts";

export function ExitTest({ roundTrips, sizeUsd }: { roundTrips: RoundTrip[] | null; sizeUsd: number }) {
  const rows = [...(roundTrips ?? [])].sort((a, b) => a.multiplier - b.multiplier);
  const main = rows.find((r) => r.multiplier === 1);

  if (!main) {
    return (
      <section className="panel exit" aria-labelledby="exit-title">
        <h2 id="exit-title" className="section-title">Cost by size</h2>
        <p className="panel-empty">No quote at {usd(sizeUsd)}. Try a smaller size.</p>
      </section>
    );
  }

  return (
    <section className="panel exit" aria-labelledby="exit-title">
      <div className="panel-head">
        <h2 id="exit-title" className="section-title">Cost by size</h2>
        <p className="section-note">{thresholdSentence}</p>
      </div>
      <table className="exit-table">
        <caption className="sr-only">Buy then sell quotes at three trade sizes</caption>
        <thead>
          <tr>
            <th scope="col">You put in</th>
            <th scope="col">You get back</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.multiplier} className={r.multiplier === 1 ? "is-main" : undefined}>
              <th scope="row">
                {usd(r.inUsd)} <span className="exit-mult">{r.multiplier === 1 ? "your size" : `${r.multiplier}x`}</span>
              </th>
              {isQuoted(r) ? (
                <>
                  <td>{backUsd(r.outUsd, r.inUsd)}</td>
                  <td className={`loss-text-${lossTone(r.lossPct)}`}>{signedPct(-r.lossPct)}</td>
                </>
              ) : (
                <td colSpan={2} className="loss-text-fail" title={noSellRouteDetail}>{noSellRoute}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="panel-foot">
        Jupiter quote at <time dateTime={main.quotedAt}>{utcStamp(main.quotedAt)}</time>. Prices move.
      </p>
      <details className="signal-more">
        <summary>Show routes</summary>
        <ul className="source-list">
          {rows.map((r) => (
            <li key={r.multiplier}>
              <span>{usd(r.inUsd)}</span>
              <span>
                Buy via {[...new Set(r.buyRoute)].join(", ") || "no route"}. Sell via {[...new Set(r.sellRoute)].join(", ") || "no route"}.
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
