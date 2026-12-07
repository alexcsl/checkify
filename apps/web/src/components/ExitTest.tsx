import { defaultPolicy, type RoundTrip } from "@checkify/core";
import { backUsd, isQuoted, noSellRoute, noSellRouteDetail, signedPct, thresholdSentence, usd, utcStamp, type QuotedTrip } from "../format.ts";

const band = defaultPolicy.exitLossPct1x;

function zone(lossPct: number): "pass" | "caution" | "fail" {
  if (lossPct <= band.pass) return "pass";
  if (lossPct > band.fail) return "fail";
  return "caution";
}

export function ExitTest({ roundTrips, sizeUsd, hideHeadline = false }: { roundTrips: RoundTrip[] | null; sizeUsd: number; hideHeadline?: boolean }) {
  const rows = [...(roundTrips ?? [])].sort((a, b) => a.multiplier - b.multiplier);
  const main = rows.find((r) => r.multiplier === 1);

  if (!main) {
    return (
      <section className="exit" aria-labelledby="exit-title">
        <h2 id="exit-title" className="section-title">Exit test</h2>
        <p className="exit-headline exit-empty">
          No round-trip quote was available for {usd(sizeUsd)}. Jupiter may have no route for this token right now.
        </p>
      </section>
    );
  }

  const quoted = rows.filter(isQuoted);
  const mainQuoted = isQuoted(main) ? main : null;
  const maxLoss = Math.max(...quoted.map((r) => r.lossPct), 0);
  const step = maxLoss > 40 ? 25 : 5;
  const scaleMax = Math.min(100, Math.max(band.fail + 5, Math.ceil(maxLoss / step) * step));
  const at = (pct: number) => `${(Math.min(Math.max(pct, 0), scaleMax) / scaleMax) * 100}%`;
  const labels = new Map<number, string>();
  let cluster: QuotedTrip[] = [];
  const flush = () => {
    if (cluster.length === 0) return;
    const lead = cluster.find((r) => r.multiplier === 1) ?? cluster[0]!;
    labels.set(lead.multiplier, cluster.map((r) => usd(r.inUsd)).join(", "));
    cluster = [];
  };
  for (const r of quoted) {
    const last = cluster[cluster.length - 1];
    if (last && ((Math.min(r.lossPct, scaleMax) - Math.min(last.lossPct, scaleMax)) / scaleMax) * 100 > 8) flush();
    cluster.push(r);
  }
  flush();
  const ticks = Array.from({ length: Math.floor(scaleMax / step) + 1 }, (_, i) => i * step);

  return (
    <section className="exit" aria-labelledby="exit-title">
      <h2 id="exit-title" className="section-title">Exit cost by trade size</h2>
      {!hideHeadline &&
        (mainQuoted ? (
          <p className={`exit-headline zone-${zone(mainQuoted.lossPct)}`}>
            Put in <strong>{usd(mainQuoted.inUsd)}</strong>, get back <strong>{backUsd(mainQuoted.outUsd, mainQuoted.inUsd)}</strong> right now{" "}
            <span className="exit-change">({signedPct(-mainQuoted.lossPct)})</span>
          </p>
        ) : (
          <p className="exit-headline zone-fail">
            Put in <strong>{usd(main.inUsd)}</strong>: {noSellRoute.toLowerCase()}. {noSellRouteDetail}
          </p>
        ))}

      <div className="ruler" role="img" aria-label={`Round-trip loss: ${rows.map((r) => `${usd(r.inUsd)} ${isQuoted(r) ? signedPct(-r.lossPct) : noSellRoute.toLowerCase()}`).join(", ")}. ${thresholdSentence}`}>
        <div className="ruler-track">
          <span className="ruler-zone zone-pass" style={{ left: 0, width: at(band.pass) }} />
          <span className="ruler-zone zone-caution" style={{ left: at(band.pass), width: `calc(${at(band.fail)} - ${at(band.pass)})` }} />
          <span className="ruler-zone zone-fail" style={{ left: at(band.fail), right: 0 }} />
          {quoted.map((r) => (
            <span
              key={r.multiplier}
              className={`ruler-pin pin-${String(r.multiplier).replace(".", "")}`}
              style={{ left: at(r.lossPct) }}
            >
              {labels.has(r.multiplier) && <span className={`pin-label${r.lossPct / scaleMax < 0.15 ? " pin-label-start" : r.lossPct / scaleMax > 0.85 ? " pin-label-end" : ""}`}>{labels.get(r.multiplier)}</span>}
            </span>
          ))}
        </div>
        <div className="ruler-ticks" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ left: at(t) }}>{t === 0 ? "0" : `-${t}%`}</span>
          ))}
        </div>
      </div>

      <table className="exit-table">
        <caption className="sr-only">Round-trip quotes at three trade sizes</caption>
        <thead>
          <tr>
            <th scope="col">You put in</th>
            <th scope="col">You get back</th>
            <th scope="col">Change</th>
            <th scope="col" className="route-col">Route (buy, then sell)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.multiplier} className={r.multiplier === 1 ? "is-main" : undefined}>
              <th scope="row">
                {usd(r.inUsd)} <span className="exit-mult">{r.multiplier}x</span>
              </th>
              {isQuoted(r) ? (
                <>
                  <td>{backUsd(r.outUsd, r.inUsd)}</td>
                  <td className={`zone-text-${zone(r.lossPct)}`}>{signedPct(-r.lossPct)}</td>
                </>
              ) : (
                <td colSpan={2} className="zone-text-fail" title={noSellRouteDetail}>{noSellRoute}</td>
              )}
              <td className="route-col">{[...new Set(r.buyRoute)].join(", ")}; {[...new Set(r.sellRoute)].join(", ") || "no sell route"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="threshold-line">{thresholdSentence}</p>
      <p className="quote-note">
        Quote, not a guarantee. Buy quote then sell quote for the tokens received, from Jupiter at{" "}
        <time dateTime={main.quotedAt}>{utcStamp(main.quotedAt)}</time>. Prices move; the swap is re-quoted before you sign.
      </p>
    </section>
  );
}
