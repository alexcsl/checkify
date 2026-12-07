import { useEffect, useRef, useState, type FormEvent } from "react";
import { defaultPolicy, safeExitSize, type Status } from "@checkify/core";
import { CheckError, checkToken, resolveToken, type CheckResponse } from "../api.ts";
import { ExitReceipt } from "../components/ExitReceipt.tsx";
import { humanizeReason, isQuoted, noSafeSize, noSellRoute, signalOrder, tokenSymbol, usd, verdictLabel } from "../format.ts";

const DEFAULT_SIZE = 500;

const PRESET_PAIRS = [
  {
    label: "BONK vs WIF",
    a: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    b: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  },
  {
    label: "BONK vs POPCAT",
    a: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    b: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
  },
] as const;

const worstStatus: Record<CheckResponse["verdict"], Status | null> = {
  holds: null,
  caution: "caution",
  fails: "fail",
  insufficient: "insufficient",
};

function readQuery(): { a: string; b: string; size: number } {
  const params = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  const size = Number(params.get("size"));
  return { a: params.get("a") ?? "", b: params.get("b") ?? "", size: Number.isFinite(size) && size > 0 ? size : DEFAULT_SIZE };
}

type Side = { kind: "loading" } | { kind: "error"; message: string } | { kind: "done"; result: CheckResponse };

function safeText(result: CheckResponse): string | null {
  const safe = safeExitSize(result.roundTrips, defaultPolicy.exitLossPct1x.pass);
  if (!safe) return null;
  if (safe.kind === "below") return noSafeSize(safe, result.roundTrips);
  if (safe.kind === "above") return `over ${usd(safe.usd)}`;
  return `about ${usd(Math.floor(safe.usd / 10) * 10)}`;
}

function mainTrip(side: Side | null) {
  return side?.kind === "done" ? side.result.roundTrips?.find((r) => r.multiplier === 1) ?? null : null;
}

export function ComparePage() {
  const initial = readQuery();
  const [a, setA] = useState(initial.a);
  const [b, setB] = useState(initial.b);
  const [size, setSize] = useState(String(initial.size));
  const [sides, setSides] = useState<[Side, Side] | null>(null);
  const requestId = useRef(0);

  async function run(inputA: string, inputB: string, nextSize: number) {
    const id = ++requestId.current;
    setSides([{ kind: "loading" }, { kind: "loading" }]);
    const settle = async (input: string): Promise<Side> => {
      try {
        const found = await resolveToken(input);
        const mint = found.kind === "mint" ? found.mint : found.matches[0]?.mint;
        if (!mint) throw new CheckError("not_found", `No Solana token matched ${input}.`);
        return { kind: "done", result: await checkToken(mint, nextSize) };
      } catch (err) {
        return { kind: "error", message: err instanceof CheckError ? err.message : "Something went wrong while checking this token." };
      }
    };
    const next = await Promise.all([settle(inputA), settle(inputB)]);
    if (id !== requestId.current) return;
    const mintA = next[0].kind === "done" ? next[0].result.mint : inputA;
    const mintB = next[1].kind === "done" ? next[1].result.mint : inputB;
    window.history.replaceState(null, "", `#/compare?a=${encodeURIComponent(mintA)}&b=${encodeURIComponent(mintB)}&size=${nextSize}`);
    setSides([next[0], next[1]]);
  }

  useEffect(() => {
    if (initial.a && initial.b) void run(initial.a, initial.b, initial.size);
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(a.trim(), b.trim(), Number(size));
  }

  const loading = sides?.some((s) => s.kind === "loading") ?? false;
  const tripA = mainTrip(sides?.[0] ?? null);
  const tripB = mainTrip(sides?.[1] ?? null);
  let summary: string | null = null;
  if (sides && tripA && tripB && sides[0].kind === "done" && sides[1].kind === "done") {
    const nameA = tokenSymbol(sides[0].result.token?.symbol, sides[0].result.mint);
    const nameB = tokenSymbol(sides[1].result.token?.symbol, sides[1].result.mint);
    if (!isQuoted(tripA) || !isQuoted(tripB)) {
      const blocked = [!isQuoted(tripA) ? nameA : null, !isQuoted(tripB) ? nameB : null].filter(Boolean).join(" and ");
      summary = `${blocked}: ${noSellRoute.toLowerCase()} (${usd(tripA.inUsd)}).`;
    } else {
      const diff = tripA.outUsd - tripB.outUsd;
      summary =
        Math.abs(diff) < 0.001 * tripA.inUsd
          ? `${nameA} and ${nameB} cost about the same to exit at ${usd(tripA.inUsd)}.`
          : `${diff > 0 ? nameA : nameB} gives back ${usd(Math.abs(diff))} more on a ${usd(tripA.inUsd)} round trip.`;
    }
  }

  return (
    <>
      <section className="intro compare-intro" aria-labelledby="compare-title">
        <p className="eyebrow">Compare exits</p>
        <h1 id="compare-title">Which one lets you out cheaper?</h1>
        <p>Two tokens, the same trade size. Each gets a live buy and instant sell quote.</p>
      </section>

      <form className="ticket ticket-compare" onSubmit={onSubmit} aria-label="Compare two tokens">
        <div className="field field-mint">
          <label htmlFor="mint-a">First token</label>
          <input
            id="mint-a"
            value={a}
            onChange={(e) => setA(e.target.value)}
            placeholder="Mint, link, or $TICKER"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <div className="field field-mint">
          <label htmlFor="mint-b">Second token</label>
          <input
            id="mint-b"
            value={b}
            onChange={(e) => setB(e.target.value)}
            placeholder="Mint, link, or $TICKER"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <div className="field field-size">
          <label htmlFor="compare-size">Trade size</label>
          <div className="size-input">
            <span aria-hidden="true">$</span>
            <input
              id="compare-size"
              inputMode="decimal"
              value={size}
              onChange={(e) => setSize(e.target.value.replace(/[^0-9.]/g, ""))}
              required
            />
            <span className="unit">USD</span>
          </div>
        </div>
        <button type="submit" className="primary" disabled={loading}>
          {loading ? "Checking" : "Compare"}
        </button>
      </form>

      <div className="examples">
        <span id="compare-examples-label">Examples</span>
        <ul aria-labelledby="compare-examples-label">
          {PRESET_PAIRS.map((pair) => (
            <li key={pair.label}>
              <button
                type="button"
                className="chip"
                disabled={loading}
                onClick={() => {
                  setA(pair.a);
                  setB(pair.b);
                  void run(pair.a, pair.b, Number(size) || DEFAULT_SIZE);
                }}
              >
                {pair.label}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div aria-live="polite">
        {summary && <p className="compare-summary">{summary}</p>}
      </div>

      {sides && (
        <div className="compare-grid">
          {sides.map((side, i) => (
            <CompareSide key={i} side={side} size={Number(size) || DEFAULT_SIZE} />
          ))}
        </div>
      )}
    </>
  );
}

function CompareSide({ side, size }: { side: Side; size: number }) {
  if (side.kind === "loading") return <div className="skeleton compare-skeleton" aria-busy="true" />;
  if (side.kind === "error") return <p className="error-line" role="alert">{side.message}</p>;
  const { result } = side;
  const trip = result.roundTrips?.find((r) => r.multiplier === 1);
  const symbol = tokenSymbol(result.token?.symbol, result.mint);
  const safe = safeText(result);
  const topSignal =
    result.verdict === "holds"
      ? null
      : result.signals
          .filter((s) => s.status === worstStatus[result.verdict] && !defaultPolicy.contextOnlySignals.includes(s.id))
          .sort((a, b) => signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id))[0] ?? null;
  const topReason = topSignal ? humanizeReason(topSignal.reason.split(/(?<=\.)\s/)[0] ?? topSignal.reason) : null;
  return (
    <article className="compare-side" aria-label={`${symbol}: ${verdictLabel[result.verdict]}`}>
      {trip ? (
        <ExitReceipt inUsd={trip.inUsd} outUsd={trip.outUsd} verdict={result.verdict} title={symbol} />
      ) : (
        <div className={`receipt verdict-${result.verdict}`}>
          <p className="receipt-head">
            <span className="receipt-title">{symbol}</span>
            <span className="receipt-pill">{verdictLabel[result.verdict]}</span>
          </p>
          <p className="receipt-caption">No round-trip quote right now.</p>
        </div>
      )}
      {topReason && <p className="compare-reason">{topReason}</p>}
      <p className="compare-safe">
        Safe exit size <strong>{safe ?? "unknown"}</strong>
      </p>
      <a className="secondary" href={`#/?mint=${encodeURIComponent(result.mint)}&size=${size}`}>See full check</a>
    </article>
  );
}
