import { defaultPolicy } from "./policy.ts";
import { computeSignals, insiderInfo, measureSample, round1 } from "./signals.ts";
import type { ScoreFn } from "./types.ts";
import { decideConfidence, decideVerdict } from "./verdict.ts";

export const ENGINE_VERSION = "0.1.0";

export const score: ScoreFn = (snapshot, sizeUsd, policy = defaultPolicy) => {
  const sample = measureSample(snapshot);
  const signals = computeSignals(snapshot, sizeUsd, policy, sample);
  const deciding = signals.filter((s) => !policy.contextOnlySignals.includes(s.id));
  const verdict = decideVerdict(deciding);
  return {
    mint: snapshot.mint,
    sizeUsd,
    verdict,
    confidence: decideConfidence(verdict, deciding, sample, policy),
    roundTrips: snapshot.roundTrips,
    signals,
    sample: { ...sample, spanMinutes: round1(sample.spanMinutes) },
    asOf: snapshot.fetchedAt,
    engineVersion: ENGINE_VERSION,
    policyVersion: policy.version,
    insider: insiderInfo(snapshot),
  };
};
