import { evaluateSplit, splitOf } from "@checkify/bench/eval";
import type { EvalRecord } from "@checkify/bench/eval";
import { BAD_RULES, rulesOf } from "@checkify/bench/label";
import type { BadRule } from "@checkify/bench/label";
import { defaultPolicy } from "@checkify/core";
import type { Verdict } from "@checkify/core";
import { MAX_AGE_MS } from "./label.ts";
import type { BenchmarkRow, CheckStats, Repo } from "./repo.ts";

export interface Outcome {
  good: number;
  bad: number;
}

export interface ConfusionMatrix {
  holds: Outcome;
  caution: Outcome;
  fails: Outcome;
  insufficient: Outcome;
}

export interface DecidedBy {
  exitCost: Outcome;
  otherSignals: Outcome;
}

export interface BenchmarkSection {
  policyVersion: string | null;
  labelled: number;
  bad: number;
  baseRate: number | null;
  confusion: ConfusionMatrix | null;
  decidedBy: Record<Verdict, DecidedBy> | null;
  badRules: Record<BadRule, { fired: number; only: number }>;
  withoutRoundTrip: { bad: number; baseRate: number | null; confusion: ConfusionMatrix | null };
  holdsLabelled: number;
  falseHolds: number | null;
  upperBound95: number | null;
}

export interface PolicyVersionCount {
  version: string;
  labelled: number;
  heldOutLabelled: number;
  heldOutBad: number;
}

export interface BenchmarkReport {
  days: number;
  cohorts: number;
  tokensSampled: number;
  labelled: number;
  expiredUnlabelled: number;
  from: string | null;
  to: string | null;
  visitorChecks: number;
  firstLabelsOn: string;
  currentPolicyVersion: string;
  current: BenchmarkSection;
  allVersions: BenchmarkSection;
  heldOut: BenchmarkSection;
  policyVersions: PolicyVersionCount[];
}

export interface BenchmarkOptions {
  expiredUnlabelled?: number;
  policyVersion?: string;
}

const DAY_MS = 86_400_000;
const VERDICTS: Verdict[] = ["holds", "caution", "fails", "insufficient"];
const RANK: Record<string, number> = { pass: 0, insufficient: 1, caution: 2, fail: 3 };

export function decidedByExitCost(statuses: string | null): boolean {
  if (!statuses) return false;
  const deciding = statuses
    .split(",")
    .map((pair) => pair.split(":") as [string, string])
    .filter(([id]) => !(defaultPolicy.contextOnlySignals as string[]).includes(id));
  const worst = Math.max(0, ...deciding.map(([, status]) => RANK[status] ?? 0));
  const exit = deciding.find(([id]) => id === "exit_test");
  return worst > 0 && exit !== undefined && RANK[exit[1]] === worst;
}

function badRulesOf(detailsJson: string): BadRule[] {
  try {
    return rulesOf(JSON.parse(detailsJson)?.reasons);
  } catch {
    return [];
  }
}

const emptyOutcome = (): Outcome => ({ good: 0, bad: 0 });

export function buildSection(rows: BenchmarkRow[], policyVersion: string | null): BenchmarkSection {
  const heldOutRows = rows.filter((r) => splitOf(r.mint) === "heldOut");
  const records: EvalRecord[] = heldOutRows.map((r) => ({
    mint: r.mint,
    verdict: r.verdict as Verdict,
    label: r.label === "bad" ? "bad" : "ok",
  }));
  const split = evaluateSplit(records);
  const has = split.labelled > 0;
  const cell = (v: Verdict) => ({ good: split.matrix[v].ok, bad: split.matrix[v].bad });

  const decidedBy = {} as Record<Verdict, DecidedBy>;
  for (const v of VERDICTS) decidedBy[v] = { exitCost: emptyOutcome(), otherSignals: emptyOutcome() };
  const badRules = {} as Record<BadRule, { fired: number; only: number }>;
  for (const rule of BAD_RULES) badRules[rule] = { fired: 0, only: 0 };
  const independent = {} as ConfusionMatrix;
  for (const v of VERDICTS) independent[v] = emptyOutcome();
  let bad = 0;
  let independentBad = 0;
  for (const r of heldOutRows) {
    const outcome = r.label === "bad" ? "bad" : "good";
    const bucket = decidedByExitCost(r.statuses) ? "exitCost" : "otherSignals";
    decidedBy[r.verdict as Verdict][bucket][outcome]++;
    const rules = outcome === "bad" ? badRulesOf(r.detailsJson) : [];
    const independentOutcome = rules.some((rule) => rule !== "roundTrip") ? "bad" : "good";
    independent[r.verdict as Verdict][independentOutcome]++;
    if (independentOutcome === "bad") independentBad++;
    if (outcome !== "bad") continue;
    bad++;
    for (const rule of rules) {
      badRules[rule].fired++;
      if (rules.length === 1) badRules[rule].only++;
    }
  }

  return {
    policyVersion,
    labelled: split.labelled,
    bad,
    baseRate: has ? bad / split.labelled : null,
    confusion: has
      ? { holds: cell("holds"), caution: cell("caution"), fails: cell("fails"), insufficient: cell("insufficient") }
      : null,
    decidedBy: has ? decidedBy : null,
    badRules,
    withoutRoundTrip: {
      bad: independentBad,
      baseRate: has ? independentBad / split.labelled : null,
      confusion: has ? independent : null,
    },
    holdsLabelled: split.holdsKnown,
    falseHolds: split.holdsKnown > 0 ? split.falseHolds : null,
    upperBound95: split.holdsKnown > 0 ? split.falseHoldsUpper95 : null,
  };
}

function versionCounts(rows: BenchmarkRow[]): PolicyVersionCount[] {
  const by = new Map<string, PolicyVersionCount>();
  for (const r of rows) {
    const v = by.get(r.policyVersion) ?? { version: r.policyVersion, labelled: 0, heldOutLabelled: 0, heldOutBad: 0 };
    v.labelled++;
    if (splitOf(r.mint) === "heldOut") {
      v.heldOutLabelled++;
      if (r.label === "bad") v.heldOutBad++;
    }
    by.set(r.policyVersion, v);
  }
  return [...by.values()].sort((a, b) => b.version.localeCompare(a.version));
}

export function buildBenchmark(
  rows: BenchmarkRow[],
  stats: CheckStats,
  nowMs: number,
  options: BenchmarkOptions = {},
): BenchmarkReport {
  const policyVersion = options.policyVersion ?? defaultPolicy.version;
  const first = stats.firstCheckAt ? Date.parse(stats.firstCheckAt) : nowMs;
  const allVersions = buildSection(rows, null);
  return {
    days: stats.checkDays,
    cohorts: stats.checkDays,
    tokensSampled: stats.tokensSampled,
    labelled: rows.length,
    expiredUnlabelled: options.expiredUnlabelled ?? 0,
    from: stats.firstCheckAt?.slice(0, 10) ?? null,
    to: stats.lastCheckAt?.slice(0, 10) ?? null,
    visitorChecks: stats.visitorChecks,
    firstLabelsOn: new Date(first + DAY_MS).toISOString().slice(0, 10),
    currentPolicyVersion: policyVersion,
    current: buildSection(rows.filter((r) => r.policyVersion === policyVersion), policyVersion),
    allVersions,
    heldOut: allVersions,
    policyVersions: versionCounts(rows),
  };
}

export async function loadBenchmark(repo: Repo, nowMs: number): Promise<BenchmarkReport> {
  const [rows, stats, expiredUnlabelled] = await Promise.all([
    repo.listBenchmarkRows(),
    repo.checkStats(),
    repo.countExpiredUnlabelled(new Date(nowMs - MAX_AGE_MS).toISOString()),
  ]);
  return buildBenchmark(rows, stats, nowMs, { expiredUnlabelled });
}
