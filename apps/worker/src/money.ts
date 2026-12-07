export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function dollarsBack(outUsd: number, inUsd: number): number {
  return outUsd < inUsd ? Math.floor(outUsd * 100 + 1e-6) / 100 : round2(outUsd);
}

export function nullableDollarsBack(outUsd: number | null, inUsd: number): number | null {
  return outUsd === null || !Number.isFinite(outUsd) ? null : dollarsBack(outUsd, inUsd);
}

export function nullablePct(pct: number | null): number | null {
  return pct === null || !Number.isFinite(pct) ? null : round2(pct);
}
