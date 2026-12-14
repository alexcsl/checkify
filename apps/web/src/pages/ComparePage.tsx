import { useEffect, useRef, useState, type FormEvent } from "react";
import { defaultPolicy, safeExitSize, type Status } from "@checkify/core";
import { CheckError, checkToken, getBoard, getQuote, isMint, resolveToken, type BoardItem, type CheckResponse, type ResolveMatch } from "../api.ts";
import { ExitReceipt } from "../components/ExitReceipt.tsx";
import {
  backUsd, humanizeReason, isQuoted, lossTone, marketFacts, noSafeSize, shortAddress, signalOrder, signedPct, tokenSymbol, usd, usdCompact,
  verdictLabel,
} from "../format.ts";

const DEFAULT_SIZE = 500;

type Pick = { symbol: string; mint: string };
type Preset = { label: string; note: string; a: Pick; b: Pick };

const BONK: Pick = { symbol: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" };
const WIF: Pick = { symbol: "WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" };
const POPCAT: Pick = { symbol: "POPCAT", mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr" };

const STATIC_PRESETS: Preset[] = [
  { label: "BONK vs WIF", note: "both liquid", a: BONK, b: WIF },
  { label: "BONK vs POPCAT", note: "big vs mid", a: BONK, b: POPCAT },
];

const newestFirst = (x: BoardItem, y: BoardItem) => Date.parse(y.checkedAt) - Date.parse(x.checkedAt);

/**
 * BONK against the newest board token that failed on exit cost, so the gap is plain.
 * Board holds are rare and new, and often re-check as Not verified, so the liquid side stays BONK.
 * The trap loses 20 to 60%: past 60% the pool is often already drained and quotes nothing.
 */
function contrastPreset(fails: BoardItem[]): Preset | null {
  const trap = fails
    .filter((i) => i.reasonSignal === "exit_test" && i.exitLossPct !== null && i.exitLossPct >= 20 && i.exitLossPct < 60 && i.exitOutUsd !== null && i.exitOutUsd > 0)
    .sort(newestFirst)[0];
  if (!trap) return null;
  const b = { symbol: tokenSymbol(trap.symbol, trap.mint), mint: trap.mint };
  return { label: `BONK vs ${b.symbol}`, note: "liquid vs thin", a: BONK, b };
}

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

type Side = { kind: "loading" } | { kind: "error"; message: string } | { kind: "picker"; input: string; matches: ResolveMatch[] } | { kind: "done"; result: CheckResponse };
/** What the input shows, and the mint it stands for once known, so "$BONK" can be shown without re-resolving it. */
type Entry = { text: string; mint: string | null };

const entryFor = (raw: string): Entry => ({ text: raw, mint: isMint(raw) ? raw : null });

function safeText(result: CheckResponse): string | null {
  const safe = safeExitSize(result.roundTrips, defaultPolicy.exitLossPct1x.pass);
  if (!safe) return null;
  if (safe.kind === "below") return noSafeSize(safe, result.roundTrips);
  if (safe.kind === "above") return `over ${usd(safe.usd)}`;
  return `about ${usd(Math.floor(safe.usd / 10) * 10)}`;
}

/** Matches backUsd, so the gap always equals the difference of the two amounts shown. */
const floorCents = (v: number) => Math.floor(v * 100 + 1e-6) / 100;

function mainTrip(side: Side | null) {
  return side?.kind === "done" ? side.result.roundTrips?.find((r) => r.multiplier === 1) ?? null : null;
}

export function ComparePage() {
  const initial = readQuery();
  const [a, setA] = useState<Entry>(entryFor(initial.a));
  const [b, setB] = useState<Entry>(entryFor(initial.b));
  const [size, setSize] = useState(String(initial.size));
  const [sides, setSides] = useState<[Side, Side] | null>(null);
  const [contrast, setContrast] = useState<Preset | null>(null);
  const requestId = useRef(0);

  async function run(inputA: Entry, inputB: Entry, nextSize: number) {
    const id = ++requestId.current;
    setSides([{ kind: "loading" }, { kind: "loading" }]);
    const settle = async (input: Entry, which: string): Promise<Side> => {
      try {
        let mint = input.mint;
        if (!mint) {
          const found = await resolveToken(input.text);
          if (found.kind === "matches") return { kind: "picker", input: input.text, matches: found.matches };
          mint = found.mint;
        }
        if (!mint) throw new CheckError("not_found", "no match.");
        return { kind: "done", result: await checkToken(mint, nextSize) };
      } catch (err) {
        const text = err instanceof CheckError && err.kind !== "not_found" ? err.message : "no match. Paste the token address.";
        return { kind: "error", message: `${which}: ${text}` };
      }
    };
    const next = await Promise.all([settle(inputA, "First token"), settle(inputB, "Second token")]);
    if (id !== requestId.current) return;
    const named = (side: Side, input: Entry): Entry =>
      side.kind === "done" ? { text: input.text.replace(/^\$/, ""), mint: side.result.mint } : input;
    const entryA = named(next[0], inputA);
    const entryB = named(next[1], inputB);
    setA(entryA);
    setB(entryB);
    window.history.replaceState(
      null,
      "",
      `#/compare?a=${encodeURIComponent(entryA.mint ?? inputA.text)}&b=${encodeURIComponent(entryB.mint ?? inputB.text)}&size=${nextSize}`,
    );
    setSides([next[0], next[1]]);
  }

  useEffect(() => {
    if (initial.a && initial.b) void run(entryFor(initial.a), entryFor(initial.b), initial.size);
    let live = true;
    getBoard("fails", 40)
      .then(async (fails) => {
        const preset = contrastPreset(fails.items);
        if (!preset) return;
        const quote = await getQuote(preset.b.mint, DEFAULT_SIZE);
        const main = quote?.roundTrips?.find((t) => t.multiplier === 1);
        if (live && main && isQuoted(main) && main.outUsd > 0) setContrast(preset);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run({ text: a.text.trim(), mint: a.mint }, { text: b.text.trim(), mint: b.mint }, Number(size));
  }

  function choose(p: Preset) {
    const ea = { text: p.a.symbol, mint: p.a.mint };
    const eb = { text: p.b.symbol, mint: p.b.mint };
    setA(ea);
    setB(eb);
    void run(ea, eb, Number(size) || DEFAULT_SIZE);
  }

  function chooseMatch(which: 0 | 1, match: ResolveMatch) {
    const selected = { text: tokenSymbol(match.symbol, match.mint), mint: match.mint };
    void run(which === 0 ? selected : a, which === 1 ? selected : b, Number(size) || DEFAULT_SIZE);
  }

  const presets = [...STATIC_PRESETS, ...(contrast ? [contrast] : [])];
  const loading = sides?.some((s) => s.kind === "loading") ?? false;
  const tripA = mainTrip(sides?.[0] ?? null);
  const tripB = mainTrip(sides?.[1] ?? null);
  let summary: string | null = null;
  if (sides && tripA && tripB && sides[0].kind === "done" && sides[1].kind === "done") {
    const ra = sides[0].result;
    const rb = sides[1].result;
    const nameA = tokenSymbol(ra.token?.symbol, ra.mint);
    const nameB = tokenSymbol(rb.token?.symbol, rb.mint);
    const sellable = (t: typeof tripA) => isQuoted(t) && t.outUsd > 0;
    if (!sellable(tripA) || !sellable(tripB)) {
      summary = [sellable(tripA) ? null : nameA, sellable(tripB) ? null : nameB]
        .filter((name): name is string => name !== null)
        .map((name) => `${name} can't be sold right now.`)
        .join(" ");
    } else if (isQuoted(tripA) && isQuoted(tripB)) {
      const diff = floorCents(tripA.outUsd) - floorCents(tripB.outUsd);
      const [win, lose] = diff > 0 ? [{ name: nameA, r: ra }, { name: nameB, r: rb }] : [{ name: nameB, r: rb }, { name: nameA, r: ra }];
      const caveat = win.r.verdict !== lose.r.verdict ? `, but ${lose.name} is ${verdictLabel[lose.r.verdict]}` : "";
      summary =
        Math.abs(diff) < 0.001 * tripA.inUsd
          ? `${nameA} and ${nameB} cost about the same to sell at ${usd(tripA.inUsd)}.`
          : `${win.name} gives back ${usd(Math.abs(diff))} more on ${usd(tripA.inUsd)}${caveat}.`;
    }
  }

  return (
    <div className="pg compare-page">
      <header className="pg-head" aria-labelledby="compare-title">
        <h1 id="compare-title">Which is cheaper to sell?</h1>
        <p>Two tokens, the same trade size, live buy and sell quotes.</p>
      </header>

      <form className="ticket ticket-compare" onSubmit={onSubmit} aria-label="Compare two tokens">
        <div className="field field-mint">
          <label htmlFor="mint-a">First token</label>
          <input
            id="mint-a"
            value={a.text}
            onChange={(e) => setA({ text: e.target.value, mint: null })}
            placeholder="Address, link or $TICKER"
            autoComplete="off"
            spellCheck={false}
            title={a.mint ?? undefined}
            required
          />
        </div>
        <div className="field field-mint">
          <label htmlFor="mint-b">Second token</label>
          <input
            id="mint-b"
            value={b.text}
            onChange={(e) => setB({ text: e.target.value, mint: null })}
            placeholder="Address, link or $TICKER"
            autoComplete="off"
            spellCheck={false}
            title={b.mint ?? undefined}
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
        <button type="submit" className="primary has-icon" disabled={loading}>
          {loading ? "Checking" : "Compare"}
        </button>
      </form>

      <p className="pg-try">
        Try{" "}
        {presets.map((p, i) => (
          <span className="pg-try-item" key={p.label}>
            {i > 0 && ", "}
            <button type="button" className="pg-try-link" disabled={loading} onClick={() => choose(p)}>{p.label}</button>
            <span className="pg-try-note">{p.note}</span>
          </span>
        ))}
      </p>

      <div aria-live="polite">{summary && <p className="compare-summary">{summary}</p>}</div>

      {sides && (
        <div className="compare-grid pg-compare-grid">
          {sides.map((side, i) => (
            <CompareSide key={i} side={side} size={Number(size) || DEFAULT_SIZE} onPick={(match) => chooseMatch(i as 0 | 1, match)} />
          ))}
        </div>
      )}

      {sides && sides[0].kind === "done" && sides[1].kind === "done" && (
        <>
          <DeltaTable a={sides[0].result} b={sides[1].result} />
          <p className="pg-source">Pools and reserves: CoinGecko. Quotes: Jupiter.</p>
        </>
      )}
    </div>
  );
}

function reserveUsd(r: CheckResponse): number | null {
  return r.signals.find((s) => s.id === "liquidity_age")?.value ?? null;
}

type Cell = { text: string; score: number | null; tone?: "pass" | "caution" | "fail"; verdict?: CheckResponse["verdict"] };

function DeltaTable({ a, b }: { a: CheckResponse; b: CheckResponse }) {
  const symA = tokenSymbol(a.token?.symbol, a.mint);
  const symB = tokenSymbol(b.token?.symbol, b.mint);
  const trip = (r: CheckResponse) => r.roundTrips?.find((t) => t.multiplier === 1) ?? null;
  const ta = trip(a);
  const tb = trip(b);
  const back = (t: ReturnType<typeof trip>): Cell =>
    t && isQuoted(t) && t.outUsd > 0 ? { text: backUsd(t.outUsd, t.inUsd), score: t.outUsd } : { text: "Can't sell", score: null };
  const loss = (t: ReturnType<typeof trip>): Cell =>
    t && isQuoted(t) ? { text: signedPct(-t.lossPct), score: -t.lossPct, tone: lossTone(t.lossPct) } : { text: "-", score: null };
  const safeScore = (r: CheckResponse): number | null => {
    const s = safeExitSize(r.roundTrips, defaultPolicy.exitLossPct1x.pass);
    if (!s) return null;
    return s.kind === "below" ? 0 : s.kind === "above" ? s.usd * 2 : s.usd;
  };
  const safe = (r: CheckResponse): Cell => ({ text: safeText(r)?.replace(/^None\..*/, "None") ?? "Unknown", score: safeScore(r) });
  const pool = (r: CheckResponse): Cell => {
    const v = reserveUsd(r);
    return v === null ? { text: "-", score: null } : { text: usdCompact(v), score: v };
  };
  const volume = (r: CheckResponse): Cell => {
    const v = marketFacts(r.signals, r.insider).volume24hUsd;
    return v === null ? { text: "-", score: null } : { text: usdCompact(v), score: null };
  };
  const holders = (r: CheckResponse): Cell => {
    const v = marketFacts(r.signals, r.insider).top10Pct;
    return v === null ? { text: "-", score: null } : { text: `${Number(v.toFixed(1))}%`, score: -v };
  };
  const lines: { label: string; ca: Cell; cb: Cell; gap: string | null }[] = [
    {
      label: "You get back",
      ca: back(ta),
      cb: back(tb),
      gap: ta && tb && isQuoted(ta) && isQuoted(tb) ? usd(Math.abs(floorCents(ta.outUsd) - floorCents(tb.outUsd))) : null,
    },
    {
      label: "Loss",
      ca: loss(ta),
      cb: loss(tb),
      gap: ta && tb && isQuoted(ta) && isQuoted(tb) ? `${Math.abs(ta.lossPct - tb.lossPct).toFixed(1)} pts` : null,
    },
    { label: "Safe exit size", ca: safe(a), cb: safe(b), gap: null },
    { label: "Pool reserves", ca: pool(a), cb: pool(b), gap: null },
    { label: "24h volume", ca: volume(a), cb: volume(b), gap: null },
    { label: "Top 10 holders", ca: holders(a), cb: holders(b), gap: null },
    {
      label: "Verdict",
      ca: { text: verdictLabel[a.verdict], score: null, verdict: a.verdict },
      cb: { text: verdictLabel[b.verdict], score: null, verdict: b.verdict },
      gap: null,
    },
  ];
  const better = (x: Cell, y: Cell) => x.score !== null && y.score !== null && x.score > y.score;
  const cellClass = (x: Cell, y: Cell) =>
    [
      better(x, y) ? "is-better" : null,
      x.tone && x.tone !== "pass" ? `is-${x.tone}` : null,
      x.verdict ? `pg-verdict-${x.verdict}` : null,
    ].filter(Boolean).join(" ") || undefined;
  return (
    <div className="pg-table-wrap pg-delta">
      <table className="pg-table">
        <caption>Side by side at {usd(a.sizeUsd)}</caption>
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Measure</span></th>
            <th scope="col">{symA}</th>
            <th scope="col">{symB}</th>
            <th scope="col">Gap</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label}>
              <th scope="row">{l.label}</th>
              <td className={cellClass(l.ca, l.cb)}>{l.ca.text}</td>
              <td className={cellClass(l.cb, l.ca)}>{l.cb.text}</td>
              <td className="pg-muted">{l.gap ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CompareSide({ side, size, onPick }: { side: Side; size: number; onPick: (match: ResolveMatch) => void }) {
  if (side.kind === "loading") return <div className="skeleton compare-skeleton" aria-busy="true" />;
  if (side.kind === "error") return <p className="pg-state is-error" role="alert">{side.message}</p>;
  if (side.kind === "picker") {
    return (
      <div className="pick compare-picker" role="group" aria-label={`Choose a match for ${side.input}`}>
        <p>
          {side.matches.length} tokens match &ldquo;{side.input}&rdquo;. Pick the address you expect.
        </p>
        <ul className="pick-list">
          {side.matches.map((m) => {
            const symbol = tokenSymbol(m.symbol, m.mint);
            return (
              <li key={m.mint}>
                <button type="button" className="pick-item" onClick={() => onPick(m)}>
                  <span className="pick-symbol">{symbol}</span>
                  {m.name && m.name.toLowerCase() !== symbol.toLowerCase() && <span className="pick-name">{m.name}</span>}
                  <span className="pick-meta">
                    {[m.listed ? "Listed on CoinGecko" : null, m.reserveUsd !== null ? `${usdCompact(m.reserveUsd)} in pool` : null, m.dex, shortAddress(m.mint)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }
  const { result } = side;
  const trip = result.roundTrips?.find((r) => r.multiplier === 1);
  const symbol = tokenSymbol(result.token?.symbol, result.mint);
  const topSignal =
    result.verdict === "holds"
      ? null
      : result.signals
          .filter((s) => s.status === worstStatus[result.verdict] && !defaultPolicy.contextOnlySignals.includes(s.id))
          .sort((x, y) => signalOrder.indexOf(x.id) - signalOrder.indexOf(y.id))[0] ?? null;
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
          <p className="receipt-caption">No quote right now.</p>
        </div>
      )}
      {topReason && <p className="compare-reason">{topReason}</p>}
      <a className="pg-link" href={`#/?mint=${encodeURIComponent(result.mint)}&size=${size}`}>See full check</a>
    </article>
  );
}
