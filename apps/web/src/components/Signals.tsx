import { defaultPolicy, type RoundTrip, type Signal, type Status } from "@checkify/core";
import { checkReason, checkValue, signalLabel, signalOrder, sourceText, statusLabel } from "../format.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

const contextOnly = new Set(defaultPolicy.contextOnlySignals);
const statusRank: Record<Status, number> = { fail: 0, caution: 1, insufficient: 2, pass: 3 };

function Meta({ s }: { s: Signal }) {
  return (
    <p className="check-meta">
      <span>Limit: {s.threshold.replace(/<=/g, "≤").replace(/>=/g, "≥")}</span>
      <span>Source: {sourceText(s.source, s.endpoint).name}</span>
    </p>
  );
}

function FlaggedRow({ s }: { s: Signal }) {
  return (
    <li className={`check is-flagged status-${s.status}`}>
      <p className="check-head">
        <span className="check-status">
          <StatusGlyph status={s.status} />
          {statusLabel[s.status]}
        </span>
        <span className="check-name">{signalLabel[s.id]}</span>
      </p>
      <p className="check-reason">{checkReason(s)}</p>
      <Meta s={s} />
    </li>
  );
}

function CompactRow({ s, roundTrips }: { s: Signal; roundTrips: RoundTrip[] | null }) {
  const value = checkValue(s, roundTrips);
  return (
    <li className={`check status-${s.status}`}>
      <details>
        <summary>
          <StatusGlyph status={s.status} />
          <span className="sr-only">{statusLabel[s.status]}: </span>
          <span className="check-name">{signalLabel[s.id]}</span>
          {value && <span className="check-value">{value}</span>}
        </summary>
        <div className="check-body">
          <p className="check-reason">{checkReason(s)}</p>
          <Meta s={s} />
        </div>
      </details>
    </li>
  );
}

export function Signals({ signals, roundTrips = null }: { signals: Signal[]; roundTrips?: RoundTrip[] | null }) {
  const sorted = [...signals].sort((a, b) => signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id));
  const deciding = sorted.filter((s) => !contextOnly.has(s.id));
  const context = sorted.filter((s) => contextOnly.has(s.id));
  const flagged = deciding
    .filter((s) => s.status !== "pass")
    .sort((a, b) => statusRank[a.status] - statusRank[b.status] || signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id));
  const passed = deciding.filter((s) => s.status === "pass");

  return (
    <section className="panel checks" aria-labelledby="checks-title">
      <div className="panel-head">
        <h2 id="checks-title" className="section-title">Checks</h2>
        <p className="section-note">Worst check wins. Missing data never passes.</p>
      </div>
      {flagged.length > 0 && (
        <ul className="check-list">
          {flagged.map((s) => <FlaggedRow key={s.id} s={s} />)}
        </ul>
      )}
      {passed.length > 0 && (
        <>
          <h3 className="check-group">Passed</h3>
          <ul className="check-list is-compact">
            {passed.map((s) => <CompactRow key={s.id} s={s} roundTrips={roundTrips} />)}
          </ul>
        </>
      )}
      {context.length > 0 && (
        <details className="check-context">
          <summary>Extra context</summary>
          <p className="section-note">Not reliable enough yet to change the verdict.</p>
          <ul className="check-list is-compact">
            {context.map((s) => <CompactRow key={s.id} s={s} roundTrips={roundTrips} />)}
          </ul>
        </details>
      )}
    </section>
  );
}
