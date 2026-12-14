import { useEffect, useState } from "react";
import { getBenchmark, type BadRule, type BenchmarkReport, type BenchmarkSection, type ConfusionMatrix, type Outcome } from "../api.ts";
import { verdictLabel } from "../format.ts";

const rows: (keyof ConfusionMatrix)[] = ["holds", "caution", "fails", "insufficient"];

/** Below this many graded passes, the false-hold rate is too noisy to quote as a result. */
const MIN_HOLDS_TO_JUDGE = 30;

const ruleLabel: Record<BadRule, string> = {
  drawdown: "Price fell over 50%",
  roundTrip: "$500 buy and sell lost over 15%",
  liquidity: "Pool liquidity fell over 70%",
  deadToken: "No buy route, pool gone",
};

function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** "2026-12-13" as "13 Dec". */
function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

const n = (v: number) => v.toLocaleString("en-US");
const total = (o: Outcome) => o.good + o.bad;
const share = (bad: number, all: number): number | null => (all > 0 ? bad / all : null);
const pct = (v: number | null) => (v === null ? "-" : `${Math.round(v * 100)}%`);

export function BenchmarkPage() {
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    setReport(null);
    getBenchmark().then(
      (r) => live && setReport(r),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  return (
    <article className="pg bench" aria-labelledby="bench-title">
      <header className="pg-head">
        <h1 id="bench-title">Track record</h1>
        <p>A public, graded log. We score tokens at $500, then check each one a day later.</p>
      </header>

      {failed ? (
        <p className="pg-state is-error" role="alert">
          Results didn't load.
          <button type="button" className="pg-text-btn" onClick={() => setAttempt((a) => a + 1)}>Retry</button>
        </p>
      ) : !report ? (
        <div className="pg-kpis" aria-busy="true" aria-label="Loading results">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="skeleton pg-skeleton-kpi" />
          ))}
        </div>
      ) : (
        <Report report={report} />
      )}
    </article>
  );
}

function Report({ report }: { report: BenchmarkReport }) {
  const all = report.allVersions;
  const m = all.confusion;
  if (report.labelled === 0 || !m || all.labelled === 0) {
    return (
      <p className="pg-state">
        Grading started {longDate(report.firstLabelsOn)}. First results arrive about 24h after the first checks.
      </p>
    );
  }

  const fails = m.fails;
  const base = all.baseRate;
  const noRt = all.withoutRoundTrip?.confusion ?? null;
  const noRtBase = all.withoutRoundTrip?.baseRate ?? null;
  const failsPrecision = share(fails.bad, total(fails));
  const failsNoRt = noRt ? share(noRt.fails.bad, total(noRt.fails)) : null;
  const tooFewHolds = all.holdsLabelled < MIN_HOLDS_TO_JUDGE;
  const currentGraded = report.current?.confusion ? report.current.labelled : 0;

  return (
    <>
      <div className="pg-kpis">
        {noRt && failsNoRt !== null && (
          <Kpi
            label="Market fails that went bad"
            value={pct(failsNoRt)}
            detail={`${n(noRt.fails.bad)} of ${n(total(noRt.fails))}`}
            ratio={failsNoRt}
            base={noRtBase}
            note="Graded without the exit-cost rule, so the check and the grade are independent."
          />
        )}
        <Kpi
          label="Counting the exit-cost rule"
          value={pct(failsPrecision)}
          detail={`${n(fails.bad)} of ${n(total(fails))}`}
          ratio={failsPrecision}
          base={base}
          note="Partly true by definition: the same quote decides the check and one grading rule."
        />
        <div className="pg-kpi">
          <p className="pg-kpi-label">Market holds that went bad</p>
          <p className="pg-kpi-value">
            {n(all.falseHolds ?? 0)}
            <span> of {n(all.holdsLabelled)}</span>
          </p>
          <p className="pg-kpi-note">
            {all.holdsLabelled === 0 ? "No passes graded yet." : tooFewHolds ? "Too few passes to judge yet." : null}
            {all.upperBound95 !== null && all.holdsLabelled > 0 && <> True rate could be up to {pct(all.upperBound95)} (95% bound).</>}
          </p>
        </div>
        <div className="pg-kpi">
          <p className="pg-kpi-label">Tokens graded</p>
          <p className="pg-kpi-value">{n(all.labelled)}</p>
          <p className="pg-kpi-note">
            From {n(report.tokensSampled)} tokens sampled over {n(report.days)} days.
          </p>
        </div>
      </div>

      {base !== null && (
        <p className="pg-reading">{pct(base)} of sampled tokens go bad within a day, so read every rate against that.</p>
      )}

      <section className="pg-section" aria-labelledby="bench-all">
        <h2 id="bench-all">Every graded verdict</h2>
        {report.currentPolicyVersion && (
          <p className="pg-note pg-current">
            Current rules ({shortDate(report.currentPolicyVersion)}):{" "}
            {currentGraded > 0
              ? `${n(currentGraded)} ${currentGraded === 1 ? "token" : "tokens"} graded so far, in the first table.`
              : "first grades arrive about 24h after release."}
          </p>
        )}
        {currentGraded > 0 && report.current && (
          <OutcomeTable section={report.current} caption={`Current rules (${shortDate(report.currentPolicyVersion!)}), graded a day later`} />
        )}
        <OutcomeTable section={all} caption="Caution and Not verified tokens that went bad within a day" omit={["holds", "fails"]} />
        {all.decidedBy && <DecidedTable section={all} />}
        {all.bad > 0 && <RuleTable section={all} />}
        {report.expiredUnlabelled > 0 && (
          <p className="pg-note">{n(report.expiredUnlabelled)} sampled tokens could not be graded (missing data) and are left out.</p>
        )}
      </section>

      <details className="pg-details">
        <summary>How grading works</summary>
        <div>
          <p>
            Every 30 minutes we check a few Solana tokens at $500 and store the verdict. Each token is graded once, 24 to 48
            hours later. It counts as bad if its price fell over 50%, a $500 buy and sell quote lost over 15%, or its top
            pool lost over 70% of its liquidity. A token with no buy route and a drained pool also counts as bad. Good means
            all three could be measured and none tripped. These are quotes, not executed trades.
          </p>
          <p>
            The exit-cost rule is also one of the checks, so Market fails and bad partly agree by design. That is why the
            first figure above removes it.
          </p>
          <p>
            Only half of the sampled tokens are scored, picked by a hash of the mint, so limits tuned on the other half are
            never scored on the tokens they were tuned on.
          </p>
          {report.policyVersions.length > 0 && <VersionTable report={report} />}
        </div>
      </details>

      <p className="pg-source">Outcomes from CoinGecko prices and pools, and Jupiter quotes.</p>
    </>
  );
}

function Kpi({
  label, value, detail, ratio, base, note,
}: { label: string; value: string; detail: string; ratio: number | null; base: number | null; note?: string }) {
  return (
    <div className="pg-kpi">
      <p className="pg-kpi-label">{label}</p>
      <p className="pg-kpi-value">
        {value}
        <span> {detail}</span>
      </p>
      {note && <p className="pg-kpi-note">{note}</p>}
      <dl className="pg-compare-bars">
        <dt>Market fails</dt>
        <dd className="pg-bar is-main" aria-hidden="true"><span style={{ width: `${(ratio ?? 0) * 100}%` }} /></dd>
        <dt>All tokens {pct(base)}</dt>
        <dd className="pg-bar" aria-hidden="true"><span style={{ width: `${(base ?? 0) * 100}%` }} /></dd>
      </dl>
    </div>
  );
}

function OutcomeTable({ section, caption, omit = [] }: { section: BenchmarkSection; caption: string; omit?: (keyof ConfusionMatrix)[] }) {
  const m = section.confusion;
  if (!m) return null;
  const shown = rows.filter((v) => !omit.includes(v));
  const sum = rows.reduce((acc, v) => ({ good: acc.good + m[v].good, bad: acc.bad + m[v].bad }), { good: 0, bad: 0 });
  return (
    <div className="pg-table-wrap">
      <table className="pg-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Verdict</th>
            <th scope="col">Graded</th>
            <th scope="col">Bad</th>
            <th scope="col">Bad %</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((v) => (
            <tr key={v}>
              <th scope="row" className={`pg-verdict-${v}`}>{verdictLabel[v]}</th>
              <td>{n(total(m[v]))}</td>
              <td>{n(m[v].bad)}</td>
              <td>{pct(share(m[v].bad, total(m[v])))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">All tokens</th>
            <td>{n(total(sum))}</td>
            <td>{n(sum.bad)}</td>
            <td>{pct(share(sum.bad, total(sum)))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function DecidedTable({ section }: { section: BenchmarkSection }) {
  const d = section.decidedBy!;
  const lines: { label: string; o: Outcome }[] = [
    { label: "Market fails, other checks", o: d.fails.otherSignals },
    { label: "Caution, other checks", o: d.caution.otherSignals },
    { label: "Market fails, exit cost *", o: d.fails.exitCost },
    { label: "Caution, exit cost *", o: d.caution.exitCost },
  ];
  return (
    <div className="pg-table-wrap">
      <table className="pg-table">
        <caption>Which check decided the verdict</caption>
        <thead>
          <tr>
            <th scope="col">Verdict, decided by</th>
            <th scope="col">Graded</th>
            <th scope="col">Bad</th>
            <th scope="col">Bad %</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label}>
              <th scope="row">{l.label}</th>
              <td>{n(total(l.o))}</td>
              <td>{n(l.o.bad)}</td>
              <td>{pct(share(l.o.bad, total(l.o)))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">All tokens</th>
            <td>{n(section.labelled)}</td>
            <td>{n(section.bad)}</td>
            <td>{pct(share(section.bad, section.labelled))}</td>
          </tr>
        </tfoot>
      </table>
      <p className="pg-note">* The exit-cost check and one grading rule use the same quote, so these rows agree by design. They describe, they do not test.</p>
    </div>
  );
}

function RuleTable({ section }: { section: BenchmarkSection }) {
  return (
    <div className="pg-table-wrap">
      <table className="pg-table">
        <caption>Why tokens were graded bad ({n(section.bad)} tokens)</caption>
        <thead>
          <tr>
            <th scope="col">Rule</th>
            <th scope="col">Tripped</th>
            <th scope="col">Only rule</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(ruleLabel) as BadRule[]).map((r) => (
            <tr key={r}>
              <th scope="row">{ruleLabel[r]}</th>
              <td>{n(section.badRules[r].fired)}</td>
              <td>{n(section.badRules[r].only)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VersionTable({ report }: { report: BenchmarkReport }) {
  return (
    <div className="pg-table-wrap">
      <table className="pg-table">
        <caption>Tokens graded after each rules update</caption>
        <thead>
          <tr>
            <th scope="col">Rules updated</th>
            <th scope="col">Graded</th>
            <th scope="col">Scored</th>
            <th scope="col">Scored bad</th>
          </tr>
        </thead>
        <tbody>
          {report.policyVersions.map((v) => (
            <tr key={v.version}>
              <th scope="row" className="pg-nowrap">{shortDate(v.version)}</th>
              <td>{n(v.labelled)}</td>
              <td>{n(v.heldOutLabelled)}</td>
              <td>{n(v.heldOutBad)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
