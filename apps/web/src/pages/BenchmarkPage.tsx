import { useEffect, useState } from "react";
import { getBenchmark, type BenchmarkReport, type ConfusionMatrix } from "../api.ts";
import { StatsStrip } from "../components/StatsStrip.tsx";
import { verdictLabel } from "../format.ts";

const rows: (keyof ConfusionMatrix)[] = ["holds", "caution", "fails", "insufficient"];

function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function outcomeHeadline(m: ConfusionMatrix | null): string | null {
  if (!m) return null;
  const failsTotal = m.fails.good + m.fails.bad;
  const holdsTotal = m.holds.good + m.holds.bad;
  const parts: string[] = [];
  if (failsTotal > 0) {
    const rate = Math.round((m.fails.bad / failsTotal) * 100);
    parts.push(`${m.fails.bad} of ${failsTotal} Market fails (${rate}%) turned bad within 24 hours`);
  }
  if (holdsTotal > 0) {
    parts.push(`${m.holds.bad} of ${holdsTotal} Market holds turned bad`);
  }
  return parts.length ? `${parts.join(". ")}.` : null;
}

export function BenchmarkPage() {
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getBenchmark().then(setReport, () => setFailed(true));
  }, []);

  if (failed) return <p className="error-line" role="alert">Could not load the benchmark report. Reload the page to try again.</p>;
  if (!report) return <p className="status-line">Loading the benchmark report.</p>;

  const empty = report.labelled === 0;
  const m = report.heldOut.confusion;
  const headline = outcomeHeadline(m);
  const cell = (n: number | undefined) => (n === undefined ? "-" : n.toLocaleString("en-US"));

  return (
    <article className="prose-page" aria-labelledby="bench-title">
      <h1 id="bench-title">Benchmark</h1>
      <p className="lede">
        Every check is re-priced 24 hours later. A token counts as bad if it fell more than 50% from its price at check time,
        or if a real round trip lost more than 15%. Thresholds are frozen on a training half before the held-out half is
        scored.
      </p>

      <StatsStrip />

      {empty ? (
        <p className="empty-state">
          Forward test running; first labels on {longDate(report.firstLabelsOn)}. The numbers below fill in as labels arrive.
        </p>
      ) : (
        headline && <p className="notice">{headline}</p>
      )}

      <dl className="bench-stats">
        <div><dt>Cohorts</dt><dd>{report.cohorts}</dd></div>
        <div><dt>Labelled checks</dt><dd>{report.labelled}</dd></div>
        <div><dt>False holds, held out</dt><dd>{report.heldOut.falseHolds ?? "-"}</dd></div>
        <div>
          <dt>False-hold rate, 95% upper bound</dt>
          <dd>{report.heldOut.upperBound95 === null ? "-" : `${(report.heldOut.upperBound95 * 100).toFixed(1)}%`}</dd>
        </div>
      </dl>

      <table className="confusion">
        <caption>Held-out verdicts against 24-hour outcomes</caption>
        <thead>
          <tr>
            <th scope="col">Verdict</th>
            <th scope="col">Outcome good</th>
            <th scope="col">Outcome bad</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v} className={v === "holds" ? "is-critical" : undefined}>
              <th scope="row">{verdictLabel[v]}</th>
              <td>{cell(m?.[v].good)}</td>
              <td>{cell(m?.[v].bad)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="section-note">
        The number that matters most is Market holds with a bad outcome. That cell is the false-hold count, and its upper
        bound is reported instead of a single accuracy figure.
      </p>
    </article>
  );
}
