import type { Confidence, Policy, Sample, Signal, SignalId, Verdict } from "./types.ts";

type StatusOnly = Pick<Signal, "id" | "status">;

const GATING: SignalId[] = ["sample_sufficiency", "liquidity_age", "exit_test"];

export function decideVerdict(signals: StatusOnly[]): Verdict {
  if (signals.some((s) => s.status === "fail")) return "fails";
  const insufficient = signals.filter((s) => s.status === "insufficient");
  const measuredCaution = signals.some((s) => s.status === "caution");
  if (!measuredCaution && (insufficient.some((s) => GATING.includes(s.id)) || insufficient.length >= 3)) return "insufficient";
  if (signals.some((s) => s.status === "caution" || s.status === "insufficient")) return "caution";
  return "holds";
}

export function decideConfidence(verdict: Verdict, signals: StatusOnly[], sample: Sample, policy: Policy): Confidence {
  const insufficient = signals.filter((s) => s.status === "insufficient").length;
  if (verdict === "insufficient" || insufficient >= 2) return "low";
  if (signals.some((s) => s.status === "insufficient" && GATING.includes(s.id))) return "low";
  const deepSample =
    (sample.saturated === true || (sample.trades >= 2 * policy.minTrades && sample.spanMinutes >= 2 * policy.minSpanMinutes)) &&
    sample.wallets >= 2 * policy.minWallets;
  if (insufficient === 0 && deepSample) return "high";
  return "medium";
}
