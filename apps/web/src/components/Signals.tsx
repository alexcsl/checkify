import { defaultPolicy, type Signal, type Source, type Status } from "@checkify/core";
import { humanizeReason, signalLabel, signalOrder, sourceText, statusLabel } from "../format.ts";
import { StatusGlyph } from "./StatusGlyph.tsx";

const contextOnly = new Set(defaultPolicy.contextOnlySignals);
const statusRank: Record<Status, number> = { fail: 0, caution: 1, insufficient: 2, pass: 3 };
const sourceUrl: Partial<Record<Source, string>> = {
  coingecko: "https://www.coingecko.com/en/api",
  jupiter: "https://jup.ag",
};

function SignalRow({ s, flagged = false }: { s: Signal; flagged?: boolean }) {
  const src = sourceText(s.source, s.endpoint);
  const href = sourceUrl[s.source];
  return (
    <li className={`signal status-${s.status}`}>
      <div className="signal-status">
        <StatusGlyph status={s.status} />
        <span>{statusLabel[s.status]}</span>
      </div>
      <div className="signal-body">
        <p className="signal-name">
          <span>{signalLabel[s.id]}</span>
          {flagged && href && (
            <a className="signal-source" href={href} target="_blank" rel="noreferrer" title={src.detail}>
              {src.name}
            </a>
          )}
        </p>
        <p className="signal-reason">{humanizeReason(s.reason)}</p>
        <dl className="signal-meta">
          <div>
            <dt>Threshold</dt>
            <dd>{s.threshold}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{src.name}</dd>
          </div>
        </dl>
      </div>
    </li>
  );
}

export function Signals({ signals }: { signals: Signal[] }) {
  const sorted = [...signals].sort((a, b) => signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id));
  const deciding = sorted.filter((s) => !contextOnly.has(s.id));
  const context = sorted.filter((s) => contextOnly.has(s.id));
  const flagged = deciding
    .filter((s) => s.status !== "pass")
    .sort((a, b) => statusRank[a.status] - statusRank[b.status] || signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id));
  const passed = deciding.filter((s) => s.status === "pass");

  return (
    <section className="signals" aria-labelledby="signals-title">
      <h2 id="signals-title" className="section-title">What decides the verdict</h2>
      <p className="section-note">The verdict is the worst status among these signals. Missing data never produces Market holds.</p>
      {flagged.length > 0 && (
        <ul className="signal-list">
          {flagged.map((s) => <SignalRow key={s.id} s={s} flagged />)}
        </ul>
      )}
      {passed.length > 0 && (
        <details className="signal-more" open={flagged.length === 0}>
          <summary>
            {passed.length} signal{passed.length === 1 ? "" : "s"} passed
            <span className="signal-more-names">{passed.map((s) => signalLabel[s.id]).join(", ")}</span>
          </summary>
          <ul className="signal-list">
            {passed.map((s) => <SignalRow key={s.id} s={s} />)}
          </ul>
        </details>
      )}

      {context.length > 0 && (
        <details className="signal-more">
          <summary>Context only, does not change the verdict</summary>
          <p className="section-note">
            Shown for context. They do not change the verdict: arbitrage and market-making bots trade the same way wash
            traders do, and launch bundle detection is not yet validated by the benchmark.
          </p>
          <ul className="signal-list">
            {context.map((s) => <SignalRow key={s.id} s={s} />)}
          </ul>
        </details>
      )}

      <details className="signal-more">
        <summary>Data sources</summary>
        <ul className="source-list">
          {sorted.map((s) => {
            const src = sourceText(s.source, s.endpoint);
            return (
              <li key={s.id}>
                <span>{signalLabel[s.id]}</span>
                <span>
                  {src.name} <code>{src.detail}</code>
                </span>
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
