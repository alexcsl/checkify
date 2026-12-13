import { useEffect, useState } from "react";
import { getBenchmark, type BadRule, type BenchmarkReport, type BenchmarkSection, type ConfusionMatrix } from "../api.ts";
import { verdictLabel } from "../format.ts";

const rows: (keyof ConfusionMatrix)[] = ["holds", "caution", "fails", "insufficient"];

const ruleLabel: Record<BadRule, string> = {
  drawdown: "Price fell more than 50%",
  roundTrip: "$500 round-trip quote lost more than 15%",
  liquidity: "Top-pool liquidity down more than 70%",
  deadToken: "No buy route and pool drained or gone",
};

function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const n = (v: number) => v.toLocaleString("en-US");
const pct = (v: number | null) => (v === null ? "-" : `${Math.round(v * 100)}%`);

function headline(s: BenchmarkSection): string | null {
  if (!s.confusion || s.labelled === 0) return null;
  const parts = [
    `${n(s.labelled)} held-out tokens labelled so far; ${pct(s.baseRate)} of all of them went bad within 24 hours.`,
  ];
  const fails = s.confusion.fails;
  const failsTotal = fails.good + fails.bad;
  if (failsTotal > 0) {
    const byExit = s.decidedBy?.fails.exitCost.bad ?? 0;
    parts.push(`Market fails: ${n(fails.bad)} of ${n(failsTotal)} bad (${n(byExit)} decided by exit cost).`);
  }
  if (s.holdsLabelled === 0) {
    parts.push("Market holds: none labelled yet, so the false-hold rate cannot be measured.");
  } else {
    const bound = s.upperBound95 === null ? "" : ` The 95% upper bound on the false-hold rate is ${(s.upperBound95 * 100).toFixed(1)}%.`;
    parts.push(`Market holds: ${n(s.falseHolds ?? 0)} of ${n(s.holdsLabelled)} bad.${bound}`);
  }
  return parts.join(" ");
}

function VerdictTable({ section, caption }: { section: BenchmarkSection; caption: string }) {
  const m = section.confusion;
  const d = section.decidedBy;
  const pair = (good?: number, bad?: number) => (good === undefined || bad === undefined ? "-" : `${n(good)} / ${n(bad)}`);
  return (
    <table className="confusion">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Verdict</th>
          <th scope="col">Good</th>
          <th scope="col">Bad</th>
          {d && <th scope="col">Exit cost, good / bad</th>}
          {d && <th scope="col">Other signals, good / bad</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((v) => (
          <tr key={v}>
            <th scope="row">{verdictLabel[v]}</th>
            <td>{m ? n(m[v].good) : "-"}</td>
            <td>{m ? n(m[v].bad) : "-"}</td>
            {d && <td>{v === "holds" ? "-" : pair(d[v].exitCost.good, d[v].exitCost.bad)}</td>}
            {d && <td>{v === "holds" ? "-" : pair(d[v].otherSignals.good, d[v].otherSignals.bad)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RuleTable({ section }: { section: BenchmarkSection }) {
  return (
    <table className="confusion">
      <caption>Why held-out tokens were labelled bad ({n(section.bad)} tokens)</caption>
      <thead>
        <tr>
          <th scope="col">Rule</th>
          <th scope="col">Tokens it applied to</th>
          <th scope="col">Only rule that applied</th>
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
  );
}

export function BenchmarkPage() {
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    getBenchmark().then(
      (r) => live && setReport(r),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (failed) {
    return (
      <p className="error-line" role="alert">
        Could not load the benchmark report.{" "}
        <button type="button" className="buy-text" onClick={() => setAttempt((a) => a + 1)}>Retry</button>
      </p>
    );
  }
  if (!report) return <p className="status-line">Loading the benchmark report.</p>;

  const all = report.allVersions;
  const current = report.current;
  const lead = headline(all);

  return (
    <article className="prose-page bench-page" aria-labelledby="bench-title">
      <h1 id="bench-title">Track record</h1>
      <p className="lede">
        Every 30 minutes Checkify scores sampled Solana tokens at $500 and checks 24 to 48 hours later whether each held-out token held up.
      </p>

      {report.labelled === 0 ? (
        <p className="empty-state">
          Forward test running; first labels on {longDate(report.firstLabelsOn)}. The numbers below fill in as labels arrive.
        </p>
      ) : (
        lead && <p className="notice bench-lead">{lead}</p>
      )}

      <VerdictTable section={all} caption="Held-out verdicts under all policy versions against 24h outcomes" />
      {all.decidedBy && (
        <p className="section-note">
          A Market fails verdict decided by exit cost means the check's own $500 round-trip quote lost more than 15%, which is
          also one of the bad rules. Those rows agree partly by construction. The table below removes that rule.
        </p>
      )}

      <details className="signal-more bench-details">
        <summary>How outcomes are labelled</summary>
        <div className="bench-details-body">
          <p>
            Every 30 minutes the worker checks a few Solana tokens at a $500 size and stores the verdict. Each token is labelled
            once, 24 to 48 hours later. It counts as bad if any of these happened: its price fell more than 50% below the check
            price within 24 hours, a $500 Jupiter buy then sell quote lost more than 15%, or its top pool's liquidity fell more
            than 70%. A token with no buy route whose pool was drained or removed also counts as bad. It counts as good only when
            all three measures were available and none was tripped. These are quotes, not executed trades.
          </p>
          <p>
            Results cover the held-out half of tokens, chosen by a hash of the mint address, so thresholds tuned on the other half
            are not scored on the tokens they were tuned on.
          </p>
        </div>
      </details>

      {all.withoutRoundTrip?.confusion && (
        <>
          <VerdictTable
            section={{ ...all, confusion: all.withoutRoundTrip.confusion, decidedBy: null }}
            caption="The same verdicts, with bad judged only by price drop, liquidity loss and dead tokens"
          />
          <p className="section-note">
            Without the round-trip rule, {pct(all.withoutRoundTrip.baseRate)} of held-out tokens went bad. Market fails:{" "}
            {n(all.withoutRoundTrip.confusion.fails.bad)} of {n(all.withoutRoundTrip.confusion.fails.good + all.withoutRoundTrip.confusion.fails.bad)} bad.
            Market holds: {n(all.withoutRoundTrip.confusion.holds.bad)} of {n(all.withoutRoundTrip.confusion.holds.good + all.withoutRoundTrip.confusion.holds.bad)} bad.
          </p>
        </>
      )}

      <dl className="bench-stats">
        <div><dt>Days sampled</dt><dd>{n(report.days)}</dd></div>
        <div><dt>Tokens sampled</dt><dd>{n(report.tokensSampled)}</dd></div>
        <div><dt>Held-out tokens labelled</dt><dd>{n(all.labelled)}</dd></div>
        <div><dt>Share that went bad</dt><dd>{pct(all.baseRate)}</dd></div>
      </dl>

      {report.expiredUnlabelled > 0 && (
        <p className="section-note">
          {n(report.expiredUnlabelled)} sampled tokens could not be labelled (missing data) and are excluded.
        </p>
      )}

      <h2>Current policy{report.currentPolicyVersion ? ` (${report.currentPolicyVersion})` : ""}</h2>
      {current && current.labelled > 0 ? (
        <>
          <p>{headline(current)}</p>
          <VerdictTable section={current} caption="Held-out verdicts under the current policy against outcomes" />
        </>
      ) : (
        <p className="section-note">
          No held-out tokens checked under the current policy have been labelled yet. Labels arrive 24 to 48 hours after a
          check, so this section fills in as those checks pass 24 hours.
        </p>
      )}

      {all.bad > 0 && <RuleTable section={all} />}

      {report.policyVersions.length > 0 && (
        <table className="confusion">
          <caption>Labelled tokens by policy version</caption>
          <thead>
            <tr>
              <th scope="col">Policy version</th>
              <th scope="col">Labelled</th>
              <th scope="col">Held out</th>
              <th scope="col">Held out, bad</th>
            </tr>
          </thead>
          <tbody>
            {report.policyVersions.map((v) => (
              <tr key={v.version}>
                <th scope="row">{v.version}</th>
                <td>{n(v.labelled)}</td>
                <td>{n(v.heldOutLabelled)}</td>
                <td>{n(v.heldOutBad)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {all.upperBound95 !== null && (
        <p className="section-note">
          The number that matters most is Market holds with a bad outcome. That is the false-hold count, and its 95% upper
          bound is reported instead of a single accuracy figure.
        </p>
      )}
    </article>
  );
}
