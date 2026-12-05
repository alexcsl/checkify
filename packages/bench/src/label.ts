import type { OutcomeLabel } from "./types.ts";

export const DRAWDOWN_BAD_PCT = 50;
export const ROUND_TRIP_BAD_PCT = 15;
export const LIQUIDITY_BAD_PCT = -70;
const HOUR = 3600;

export interface OutcomeMeasures {
  maxDrawdownPct: number | null;
  roundTripLossPct: number | null;
  liquidityChangePct: number | null;
  buyRoute?: boolean | null;
  poolGone?: boolean;
}

export type BadRule = "drawdown" | "roundTrip" | "liquidity" | "deadToken";
export const BAD_RULES: BadRule[] = ["drawdown", "roundTrip", "liquidity", "deadToken"];
export const DEAD_TOKEN_REASON = "dead token: no buy route and pool drained or gone";

const RULE_PATTERNS: [BadRule, RegExp][] = [
  ["drawdown", /^drawdown -?\d/],
  ["roundTrip", /^round-trip loss -?\d/],
  ["liquidity", /^liquidity -?\d/],
  ["deadToken", /^dead token:/],
];

export function rulesOf(reasons: unknown): BadRule[] {
  if (!Array.isArray(reasons)) return [];
  return RULE_PATTERNS.filter(([, re]) => reasons.some((r) => typeof r === "string" && re.test(r))).map(([rule]) => rule);
}

export function ohlcvQuery(endSec: number, mint: string): string {
  return `aggregate=1&before_timestamp=${endSec + HOUR}&limit=48&currency=usd&token=${mint}&include_empty_intervals=true`;
}

export function drawdownWindow(cohortAtMs: number): { startSec: number; endSec: number } {
  return {
    startSec: Math.ceil(cohortAtMs / 1000 / HOUR) * HOUR,
    endSec: Math.floor(cohortAtMs / 1000) + 24 * HOUR,
  };
}

export function maxDrawdownPct(ohlcvList: unknown, cohortAtMs: number, entryPriceUsd: number): number | null {
  if (!Array.isArray(ohlcvList) || !(entryPriceUsd > 0)) return null;
  const { startSec, endSec } = drawdownWindow(cohortAtMs);
  const lows = ohlcvList
    .filter((c: unknown[]) => Number(c[0]) >= startSec && Number(c[0]) <= endSec)
    .map((c: unknown[]) => Number(c[3]))
    .filter((v: number) => Number.isFinite(v) && v > 0);
  if (lows.length < 12) return null;
  const min = Math.min(...lows);
  return Math.max(0, ((entryPriceUsd - min) / entryPriceUsd) * 100);
}

export function liquidityChangePct(beforeUsd: number, afterUsd: number): number | null {
  if (!(beforeUsd > 0) || !Number.isFinite(afterUsd)) return null;
  return ((afterUsd - beforeUsd) / beforeUsd) * 100;
}

export function classifyOutcome(m: OutcomeMeasures): { label: OutcomeLabel; reasons: string[] } {
  const { maxDrawdownPct: dd, roundTripLossPct: loss, liquidityChangePct: liq } = m;
  const reasons: string[] = [];
  if (dd !== null && dd > DRAWDOWN_BAD_PCT) reasons.push(`drawdown ${dd.toFixed(1)}% > ${DRAWDOWN_BAD_PCT}%`);
  if (loss !== null && loss > ROUND_TRIP_BAD_PCT) reasons.push(`round-trip loss ${loss.toFixed(1)}% > ${ROUND_TRIP_BAD_PCT}%`);
  if (liq !== null && liq < LIQUIDITY_BAD_PCT) reasons.push(`liquidity ${liq.toFixed(1)}% < ${LIQUIDITY_BAD_PCT}%`);
  if (m.buyRoute === false && (m.poolGone === true || (liq !== null && liq < LIQUIDITY_BAD_PCT))) reasons.push(DEAD_TOKEN_REASON);
  const complete = dd !== null && loss !== null && liq !== null;
  const label: OutcomeLabel = reasons.length ? "bad" : complete ? "ok" : "unknown";
  if (label === "unknown") {
    if (dd === null) reasons.push("drawdown missing");
    if (loss === null) reasons.push("round-trip missing");
    if (liq === null) reasons.push("liquidity missing");
  }
  return { label, reasons };
}
