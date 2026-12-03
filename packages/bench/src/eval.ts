import { createHash } from "node:crypto";
import type { Verdict } from "@checkify/core";
import type { OutcomeLabel } from "./types.ts";

export const VERDICTS: Verdict[] = ["holds", "caution", "fails", "insufficient"];
export const LABELS: OutcomeLabel[] = ["bad", "ok", "unknown"];
export const CONFIDENCE = 0.95;

export interface EvalRecord {
  mint: string;
  verdict: Verdict;
  label: OutcomeLabel | null;
}

export type SplitName = "train" | "heldOut";
export type Matrix = Record<Verdict, Record<OutcomeLabel, number>>;

export interface SplitReport {
  entries: number;
  labelled: number;
  verdictCounts: Record<Verdict, number>;
  verdictShare: Record<Verdict, number | null>;
  matrix: Matrix;
  holdsKnown: number;
  falseHolds: number;
  falseHoldsRate: number | null;
  falseHoldsUpper95: number | null;
}

export interface EvalReport {
  confidence: number;
  split: string;
  train: SplitReport;
  heldOut: SplitReport;
}

export function splitOf(mint: string): SplitName {
  const hex = createHash("sha256").update(mint).digest("hex");
  return parseInt(hex.slice(-1), 16) % 2 === 0 ? "train" : "heldOut";
}

function logGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const cj of c) ser += cj / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betaCf(a: number, b: number, x: number): number {
  const tiny = 1e-30;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return h;
}

export function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betaCf(a, b, x)) / a : 1 - (bt * betaCf(b, a, 1 - x)) / b;
}

export function clopperPearsonUpper(x: number, n: number, confidence = CONFIDENCE): number | null {
  if (n <= 0) return null;
  if (x >= n) return 1;
  if (x === 0) return 1 - Math.pow(1 - confidence, 1 / n);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, x + 1, n - x) < confidence) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const emptyCounts = (): Record<Verdict, number> => ({ holds: 0, caution: 0, fails: 0, insufficient: 0 });

function emptyMatrix(): Matrix {
  const m = {} as Matrix;
  for (const v of VERDICTS) m[v] = { bad: 0, ok: 0, unknown: 0 };
  return m;
}

export function evaluateSplit(records: EvalRecord[]): SplitReport {
  const verdictCounts = emptyCounts();
  const matrix = emptyMatrix();
  let labelled = 0;
  for (const r of records) {
    verdictCounts[r.verdict]++;
    if (r.label) {
      matrix[r.verdict][r.label]++;
      if (r.label !== "unknown") labelled++;
    }
  }
  const total = records.length;
  const verdictShare = {} as Record<Verdict, number | null>;
  for (const v of VERDICTS) verdictShare[v] = total ? verdictCounts[v] / total : null;
  const holdsKnown = matrix.holds.bad + matrix.holds.ok;
  const falseHolds = matrix.holds.bad;
  return {
    entries: total,
    labelled,
    verdictCounts,
    verdictShare,
    matrix,
    holdsKnown,
    falseHolds,
    falseHoldsRate: holdsKnown ? falseHolds / holdsKnown : null,
    falseHoldsUpper95: clopperPearsonUpper(falseHolds, holdsKnown),
  };
}

export function evaluate(records: EvalRecord[]): EvalReport {
  const train: EvalRecord[] = [];
  const heldOut: EvalRecord[] = [];
  for (const r of records) (splitOf(r.mint) === "train" ? train : heldOut).push(r);
  return {
    confidence: CONFIDENCE,
    split: "sha256(mint) last hex digit: even is train, odd is held-out",
    train: evaluateSplit(train),
    heldOut: evaluateSplit(heldOut),
  };
}

const pct = (v: number | null, digits = 1) => (v === null ? "n/a" : `${(v * 100).toFixed(digits)}%`);

function splitMarkdown(title: string, s: SplitReport): string[] {
  const lines = [
    `## ${title}`,
    "",
    `Entries: ${s.entries}. Labelled bad or ok: ${s.labelled}. Pending or unknown: ${s.entries - s.labelled}.`,
    "",
    "| Verdict | Entries | Share | Label bad | Label ok | Label unknown |",
    "|---|---|---|---|---|---|",
  ];
  for (const v of VERDICTS) {
    const m = s.matrix[v];
    lines.push(`| ${v} | ${s.verdictCounts[v]} | ${pct(s.verdictShare[v])} | ${m.bad} | ${m.ok} | ${m.unknown} |`);
  }
  lines.push(
    "",
    `False holds (verdict holds, label bad): ${s.falseHolds} of ${s.holdsKnown} holds with a known label.`,
    `Rate: ${pct(s.falseHoldsRate)}. 95% one-sided Clopper-Pearson upper bound: ${pct(s.falseHoldsUpper95)}.`,
    "",
  );
  return lines;
}

export function renderMarkdown(report: EvalReport, meta: { generatedAt: string; cohorts: number }): string {
  return [
    "# Checkify forward-test report",
    "",
    `Generated: ${meta.generatedAt}. Cohorts: ${meta.cohorts}.`,
    `Split: ${report.split}.`,
    "Labels come from a forward test: tokens are scored at cohort time and labelled 24 hours later.",
    "bad = max drawdown over 24h above 50%, or Jupiter 500 USD round-trip loss above 15%, or top-pool liquidity down more than 70%.",
    "",
    ...splitMarkdown("Held-out", report.heldOut),
    ...splitMarkdown("Train", report.train),
  ].join("\n");
}
