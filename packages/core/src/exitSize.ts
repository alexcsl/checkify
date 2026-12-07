import type { RoundTrip } from "./types.ts";

export interface SafeExitSize {
  kind: "below" | "estimate" | "above";
  usd: number;
  maxLossPct: number;
}

export function safeExitSize(roundTrips: RoundTrip[] | null, maxLossPct: number): SafeExitSize | null {
  const pts = [...(roundTrips ?? [])].filter((r) => r.inUsd > 0).sort((a, b) => a.inUsd - b.inUsd);
  if (pts.length === 0) return null;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (first.lossPct === null || first.lossPct > maxLossPct) return { kind: "below", usd: first.inUsd, maxLossPct };
  if (pts.every((p) => p.lossPct !== null && p.lossPct <= maxLossPct)) return { kind: "above", usd: last.inUsd, maxLossPct };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (b.lossPct !== null && b.lossPct <= maxLossPct) continue;
    if (b.lossPct === null || a.lossPct === null) return { kind: "estimate", usd: a.inUsd, maxLossPct };
    const t = (maxLossPct - a.lossPct) / (b.lossPct - a.lossPct);
    return { kind: "estimate", usd: a.inUsd + t * (b.inUsd - a.inUsd), maxLossPct };
  }
  return null;
}
