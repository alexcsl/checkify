import { useEffect, useRef, useState, type FormEvent } from "react";
import { CHECK_TIMEOUT_MS, CheckError, checkToken, examples, getBenchmark, getBoard, getQuote, isMint, resolveToken, usingMocks, type BoardItem, type CheckResponse, type QuoteResponse, type ResolveMatch } from "../api.ts";
import { LiveReceipt, pickShowcase, showcaseItems } from "../components/LiveReceipt.tsx";
import { SizeSlider, pickSliderToken } from "../components/SizeSlider.tsx";
import { StickySummary } from "../components/StickySummary.tsx";
import { BoardList } from "../components/BoardList.tsx";
import { SharePanel, ShareTriggers, useShareCard } from "../components/ShareCard.tsx";
import { ExitTest } from "../components/ExitTest.tsx";
import { InsiderPanel } from "../components/InsiderPanel.tsx";
import { Signals } from "../components/Signals.tsx";
import { WalletChart } from "../components/WalletChart.tsx";
import { BuyLink } from "../components/BuyLink.tsx";
import { ExitReceipt } from "../components/ExitReceipt.tsx";
import { ExitHistory } from "../components/ExitHistory.tsx";
import { defaultPolicy, safeExitSize, type Status } from "@checkify/core";
import { FEE_BPS, backUsd, duration, feeUsd, noSafeSize, plainReason, shortAddress, signalOrder, sizeError, timeAgo, tokenSymbol, tokenTitle, usd, usdCompact, utcStamp, verdictLabel, verdictSummary } from "../format.ts";

const DEFAULT_SIZE = 500;
const SLOW_MS = 8_000;

function onHomeHash(): boolean {
  const path = window.location.hash.replace(/^#/, "").split("?")[0];
  return path === "" || path === "/";
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function readQuery(): { mint: string; size: number } {
  const query = window.location.hash.split("?")[1] ?? "";
  const params = new URLSearchParams(query);
  const size = Number(params.get("size"));
  return { mint: params.get("mint") ?? "", size: Number.isFinite(size) && size > 0 ? size : DEFAULT_SIZE };
}

type State =
  | { kind: "idle" }
  | { kind: "loading"; mint: string; quote: QuoteResponse | null; startedAt: number; slow: boolean }
  | { kind: "resolving"; query: string }
  | { kind: "pick"; query: string; matches: ResolveMatch[]; size: number }
  | { kind: "error"; message: string; field: "mint" | "size" }
  | { kind: "stalled"; mint: string; size: number; quote: QuoteResponse | null }
  | { kind: "done"; result: CheckResponse; requestedSize: number };

const LINK_PATTERN = /^(https?:\/\/|www\.)|\b(pump\.fun|dexscreener\.com|birdeye\.so|geckoterminal\.com|solscan\.io|jup\.ag)\b/i;

export function CheckPage() {
  const initial = readQuery();
  const [mint, setMint] = useState(initial.mint);
  const [size, setSize] = useState(String(initial.size));
  const [state, setState] = useState<State>({ kind: "idle" });
  const [board, setBoard] = useState<BoardItem[]>([]);
  const [boardFailed, setBoardFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const recent = board.filter((b) => b.confidence !== "low").slice(0, 3);
  const resultRef = useRef<HTMLDivElement>(null);
  const pickRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    getBoard("all", 40).then(
      (b) => live && setBoard(b.items),
      () => live && setBoardFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);

  async function run(nextMint: string, nextSize: number) {
    const id = ++requestId.current;
    abortRef.current?.abort();
    setEditing(false);
    const badSize = sizeError(nextSize);
    if (badSize) {
      setState({ kind: "error", message: badSize, field: "size" });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = Date.now();
    setState({ kind: "loading", mint: nextMint, quote: null, startedAt, slow: false });
    window.scrollTo(0, 0);
    window.history.replaceState(null, "", `#/?mint=${encodeURIComponent(nextMint)}&size=${nextSize}`);
    const slowTimer = window.setTimeout(() => {
      if (id === requestId.current) setState((s) => (s.kind === "loading" ? { ...s, slow: true } : s));
    }, SLOW_MS);
    let quote: QuoteResponse | null = null;
    try {
      quote = await Promise.race([getQuote(nextMint, nextSize), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
      if (id !== requestId.current) return;
      if (quote) setState((s) => (s.kind === "loading" ? { ...s, quote } : s));
      const result = await checkToken(nextMint, nextSize, {
        signal: controller.signal,
        timeoutMs: Math.max(CHECK_TIMEOUT_MS - (Date.now() - startedAt), 1000),
      });
      if (id !== requestId.current) return;
      setState({ kind: "done", result, requestedSize: nextSize });
      requestAnimationFrame(() => resultRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      if (id !== requestId.current) return;
      if (err instanceof CheckError && (err.kind === "timeout" || err.kind === "cancelled")) {
        setState({ kind: "stalled", mint: nextMint, size: nextSize, quote });
        return;
      }
      setState({ kind: "error", message: err instanceof CheckError ? err.message : "Something went wrong while checking this token.", field: "mint" });
    } finally {
      window.clearTimeout(slowTimer);
    }
  }

  function reset() {
    requestId.current++;
    abortRef.current?.abort();
    setEditing(false);
    setMint("");
    setSize(String(DEFAULT_SIZE));
    setState({ kind: "idle" });
  }

  function newCheck() {
    reset();
    window.history.pushState(null, "", "#/");
    requestAnimationFrame(() => {
      document.getElementById("mint")?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
    });
  }

  useEffect(() => {
    if (initial.mint) void run(initial.mint, initial.size);
    const onHash = () => {
      if (!onHomeHash()) return;
      const next = readQuery();
      if (!next.mint) {
        reset();
        window.scrollTo(0, 0);
        return;
      }
      setMint(next.mint);
      setSize(String(next.size));
      void run(next.mint, next.size);
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      requestId.current++;
      abortRef.current?.abort();
    };
  }, []);

  async function submit(input: string, nextSize: number) {
    const query = input.trim();
    if (isMint(query) || sizeError(nextSize)) return run(query, nextSize);
    const id = ++requestId.current;
    abortRef.current?.abort();
    setEditing(false);
    setState({ kind: "resolving", query });
    window.scrollTo(0, 0);
    try {
      const found = await resolveToken(query);
      if (id !== requestId.current) return;
      if (found.kind === "mint") {
        setMint(found.mint);
        return run(found.mint, nextSize);
      }
      setState({ kind: "pick", query, matches: found.matches, size: nextSize });
      requestAnimationFrame(() => pickRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      if (id !== requestId.current) return;
      setState({ kind: "error", message: err instanceof CheckError ? err.message : "Something went wrong while looking up this token.", field: "mint" });
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(mint, Number(size));
  }

  function edit() {
    setEditing(true);
    requestAnimationFrame(() => document.getElementById("mint")?.focus());
  }

  const busy = state.kind === "loading" || state.kind === "resolving";
  const mintInvalid = state.kind === "error" && state.field === "mint";
  const sizeInvalid = state.kind === "error" && state.field === "size";
  const barSymbol =
    state.kind === "done"
      ? tokenSymbol(state.result.token?.symbol, state.result.mint)
      : state.kind === "loading"
        ? shortAddress(state.mint)
        : null;
  const collapsed = barSymbol !== null && !editing;

  return (
    <>
      <div className={`hero${state.kind === "idle" ? "" : " is-compact"}${state.kind === "done" ? " is-done" : ""}`}>
      <div className="hero-main">
      {state.kind === "idle" && (
        <section className="intro" aria-labelledby="intro-title">
          <h1 id="intro-title">See your exit <span>before you buy.</span></h1>
          <p>Checkify quotes a Jupiter buy and an instant sell at your trade size, then names the one check behind the verdict.</p>
        </section>
      )}

      {barSymbol !== null && (
        <div className={`ticket-bar${collapsed ? "" : " is-open"}`}>
          <span className="ticket-bar-text">
            {barSymbol} <span aria-hidden="true">·</span> {usd(Number(size) || DEFAULT_SIZE)}
          </span>
          <button type="button" className="buy-text" onClick={edit} aria-expanded={!collapsed} aria-controls="check-form">
            Edit<span className="sr-only"> token or size</span>
          </button>
        </div>
      )}

      <form id="check-form" className={`ticket${collapsed ? " is-collapsed" : ""}`} onSubmit={onSubmit} aria-label="Check a token">
        <div className="field field-mint">
          <label htmlFor="mint">Token address or link</label>
          <input
            id="mint"
            name="mint"
            value={mint}
            onChange={(e) => setMint(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text").trim();
              if (!isMint(pasted) && !LINK_PATTERN.test(pasted)) return;
              e.preventDefault();
              setMint(pasted);
              void submit(pasted, Number(size) || DEFAULT_SIZE);
            }}
            placeholder="Mint, pump.fun or DexScreener link, $TICKER"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={mintInvalid || undefined}
            aria-describedby={mintInvalid ? "check-error" : undefined}
            required
          />
        </div>
        <div className="field field-size">
          <label htmlFor="size">Trade size</label>
          <div className="size-input">
            <span aria-hidden="true">$</span>
            <input
              id="size"
              name="size"
              inputMode="decimal"
              value={size}
              onChange={(e) => setSize(e.target.value.replace(/[^0-9.]/g, ""))}
              aria-invalid={sizeInvalid || undefined}
              aria-describedby={sizeInvalid ? "size-unit check-error" : "size-unit"}
              required
            />
            <span id="size-unit" className="unit">USD</span>
          </div>
        </div>
        <button type="submit" className="primary has-icon" disabled={busy}>
          <span>{state.kind === "resolving" ? "Finding token" : state.kind === "loading" ? "Checking" : "Check exit"}</span>
          <ArrowIcon />
        </button>
      </form>

      {state.kind === "error" && (
        <p id="check-error" className="error-line field-error" role="alert">
          {state.message}
        </p>
      )}

      <div className="examples">
        <span id="examples-label">{usingMocks ? "Recorded examples" : "Try"}</span>
        <ul aria-labelledby="examples-label">
          {examples.map((ex) => (
            <li key={ex.mint}>
              <button
                type="button"
                className="example-link"
                onClick={() => {
                  setMint(ex.mint);
                  void run(ex.mint, Number(size) || DEFAULT_SIZE);
                }}
              >
                {ex.symbol.replace(/^\$/, "")}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <p className="trust-line">
        Free to check, no wallet needed. Checkify never holds funds. <a href="#/safety">How it stays safe</a>
      </p>
      {state.kind === "idle" && (
        <p className="hero-powered">
          Market data <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">powered by CoinGecko</a>
        </p>
      )}
      </div>
      {state.kind === "idle" && !boardFailed && <HeroExample items={board} />}
      </div>

      {state.kind === "idle" && <Differences items={board} />}

      {recent.length > 0 && (state.kind === "idle" || state.kind === "error") && (
        <section className="recent" aria-labelledby="recent-title">
          <div className="recent-head">
            <h2 id="recent-title" className="subsection-title">Checked recently</h2>
            <a href="#/board">See the board</a>
          </div>
          <BoardList
            items={recent}
            compact
            onPick={(item) => {
              setMint(item.mint);
              setSize(String(item.sizeUsd));
              void run(item.mint, item.sizeUsd);
            }}
          />
        </section>
      )}

      <div aria-live="polite">
        {state.kind === "loading" && <LoadingResult quote={state.quote} slow={state.slow} onCancel={() => abortRef.current?.abort()} />}
        {state.kind === "resolving" && <p className="status-line">Finding the token for {state.query.length > 48 ? `${state.query.slice(0, 45)}...` : state.query}.</p>}
        {state.kind === "stalled" && <StalledResult quote={state.quote} onRetry={() => void run(state.mint, state.size)} />}
      </div>

      {state.kind === "pick" && (
        <div className="pick" ref={pickRef} tabIndex={-1} role="region" aria-labelledby="pick-title">
          <h2 id="pick-title" className="subsection-title">Several tokens match &ldquo;{state.query}&rdquo;. Pick one.</h2>
          <ul className="pick-list">
            {state.matches.map((m) => (
              <li key={m.mint}>
                <button
                  type="button"
                  className="pick-item"
                  onClick={() => {
                    setMint(m.mint);
                    void run(m.mint, state.size);
                  }}
                >
                  <span className="pick-symbol">{m.symbol ? m.symbol.replace(/^\$/, "") : shortAddress(m.mint)}</span>
                  {m.name && m.name.toLowerCase() !== (m.symbol ?? "").replace(/^\$/, "").toLowerCase() && <span className="pick-name">{m.name}</span>}
                  <span className="pick-meta">
                    {[m.listed ? "Listed on CoinGecko" : null, m.reserveUsd !== null ? `${usdCompact(m.reserveUsd)} liquidity` : null, m.dex, shortAddress(m.mint)].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {state.kind === "done" && (
        <div className="result" ref={resultRef} tabIndex={-1} aria-label="Check result">
          <Result result={state.result} requestedSize={state.requestedSize} onRecheck={() => void run(state.result.mint, state.requestedSize)} onNewCheck={newCheck} />
        </div>
      )}
    </>
  );
}

function Result({ result, requestedSize, onRecheck, onNewCheck }: { result: CheckResponse; requestedSize: number; onRecheck: () => void; onNewCheck: () => void }) {
  const worst: Record<CheckResponse["verdict"], Status | null> = { holds: null, caution: "caution", fails: "fail", insufficient: "insufficient" };
  const decidedBy = result.signals
    .filter((s) => s.status === worst[result.verdict] && !defaultPolicy.contextOnlySignals.includes(s.id))
    .sort((a, b) => signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id));
  const name = tokenTitle(result.token, result.mint);
  const cause = decidedBy[0] ? plainReason(result.verdict, decidedBy[0].id, decidedBy[0].reason) : null;
  const exitStatus = result.signals.find((s) => s.id === "exit_test")?.status;
  const canBuy = (result.verdict === "holds" || result.verdict === "caution") && (exitStatus === "pass" || exitStatus === "caution");
  const buyLabel = canBuy ? `Buy ${usd(requestedSize)} via Jupiter` : null;
  const unverified = useUnverifiedRecord(result.verdict === "insufficient");
  const main = result.roundTrips?.find((r) => r.multiplier === 1);
  const safe = safeExitSize(result.roundTrips, defaultPolicy.exitLossPct1x.pass);
  const safeText = !safe
    ? null
    : safe.kind === "below"
      ? noSafeSize(safe, result.roundTrips)
      : safe.kind === "above"
        ? `over ${usd(safe.usd)}`
        : `about ${usd(Math.floor(safe.usd / 10) * 10)}`;
  const heroRef = useRef<HTMLElement>(null);
  const share = useShareCard({ result, requestedSize, reason: decidedBy[0]?.reason.split(/(?<=\.)\s/)[0] ?? null });
  useEffect(() => {
    document.documentElement.dataset.verdict = result.verdict;
    return () => {
      delete document.documentElement.dataset.verdict;
    };
  }, [result.verdict]);
  useEffect(() => {
    const previous = document.title;
    document.title = `${tokenSymbol(result.token?.symbol, result.mint)}: ${verdictLabel[result.verdict]} | Checkify`;
    return () => {
      document.title = previous;
    };
  }, [result.token?.symbol, result.mint, result.verdict]);
  return (
    <>
      <StickySummary
        target={heroRef}
        symbol={result.token ? result.token.symbol.replace(/^\$/, "") : shortAddress(result.mint)}
        verdict={result.verdict}
        inUsd={main?.inUsd ?? null}
        outUsd={main?.outUsd ?? null}
        noRoute={main?.sellLimit === "exceeds_depth"}
        safeText={safe?.kind === "below" ? "none" : safeText}
        buyLabel={buyLabel}
        onBuy={goToBuy}
        onNewCheck={onNewCheck}
      />
      {usingMocks && requestedSize !== result.sizeUsd && (
        <p className="notice">
          This preview shows recorded quotes for {usd(result.sizeUsd)}, not your size.
        </p>
      )}

      <section ref={heroRef} className={`verdict result-hero verdict-${result.verdict}`} aria-labelledby="verdict-title">
        <div className="verdict-side">
        <div className="verdict-head">
          <p className="token-name">{name}</p>
          <h2 id="verdict-title">{verdictLabel[result.verdict]}</h2>
          {cause && (
            <p className="verdict-cause">
              {cause[0]!.toUpperCase() + cause.slice(1)}
              {decidedBy.length > 1 ? `, and ${decidedBy.length - 1} more below` : ""}.
            </p>
          )}
          <p className="verdict-summary">{verdictSummary[result.verdict]}</p>
          {unverified && (
            <p className="verdict-summary">
              In our track record, {unverified.bad} of {unverified.total} tokens we could not verify went bad within 24h.
            </p>
          )}
        </div>
        <dl className="verdict-meta">
          {safeText && (
            <div className="meta-strong">
              <dt>Safe exit size</dt>
              <dd>
                {safeText}
                {safe!.kind !== "below" && <span className="meta-hint"> with {safe!.maxLossPct}% or less lost</span>}
              </dd>
            </div>
          )}
          <div>
            <dt>Confidence</dt>
            <dd>{result.confidence[0]!.toUpperCase() + result.confidence.slice(1)}</dd>
          </div>
          <div>
            <dt>Checked</dt>
            <dd>
              <time dateTime={result.asOf} title={utcStamp(result.asOf)}>{timeAgo(result.asOf)}</time>{" "}
              <button type="button" className="buy-text" onClick={onRecheck}>Re-check now</button>
            </dd>
          </div>
          <div>
            <dt>Mint</dt>
            <dd className="mono-ish" title={result.mint}>{shortAddress(result.mint)}</dd>
          </div>
        </dl>
        </div>
        {main && (
          <div className="result-receipt">
            <ExitReceipt inUsd={main.inUsd} outUsd={main.outUsd} verdict={result.verdict} />
            {buyLabel && (
              <>
                <p className="fee-note">
                  Buying through Checkify adds a {FEE_BPS / 100}% fee ({feeUsd(requestedSize)} at {usd(requestedSize)}).
                </p>
                <button type="button" className="primary has-icon receipt-buy" onClick={goToBuy}>
                  <span>{buyLabel}</span>
                  <ArrowIcon />
                </button>
              </>
            )}
            <ShareTriggers share={share} />
          </div>
        )}
      </section>

      {!main && (
        <div className="share share-bar">
          <ShareTriggers share={share} />
        </div>
      )}
      <SharePanel share={share} />

      <ExitTest roundTrips={result.roundTrips} sizeUsd={result.sizeUsd} hideHeadline={Boolean(main)} />

      <p className="compare-link">
        <a href={`#/compare?a=${encodeURIComponent(result.mint)}&size=${result.sizeUsd}`}>Compare this exit with another token</a>
      </p>

      {!usingMocks && <ExitHistory mint={result.mint} sizeUsd={result.sizeUsd} refreshKey={result.asOf} />}

      <p className="sample-line">
        Sample: {result.sample.trades.toLocaleString("en-US")} trades over {duration(result.sample.spanMinutes)} from{" "}
        {result.sample.wallets.toLocaleString("en-US")} wallets. Engine {result.engineVersion}, policy {result.policyVersion}.
      </p>

      <InsiderPanel insider={result.insider} bundle={result.signals.find((s) => s.id === "launch_bundle")} />

      <Signals signals={result.signals} />

      <WalletChart trades={result.trades ?? null} />

      {canBuy ? (
        <BuyLink mint={result.mint} verdict={result.verdict} sizeUsd={requestedSize} />
      ) : (
        <section className={`buy${result.verdict === "fails" ? " buy-fails" : ""}`} aria-label="Buy">
          <p>
            {result.verdict === "fails"
              ? "No in-app buy: this market failed the check."
              : result.verdict === "insufficient"
                ? "No in-app buy: this market could not be verified."
                : "No in-app buy: the exit at this size did not pass."}
          </p>
        </section>
      )}
    </>
  );
}

export function ArrowIcon() {
  return (
    <span className="btn-icon" aria-hidden="true">
      <svg viewBox="0 0 16 16" width="14" height="14">
        <path d="M3 8h10m-4-4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function goToBuy() {
  const el = document.getElementById("buy");
  if (!el) return;
  el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  el.focus({ preventScroll: true });
}

function useUnverifiedRecord(enabled: boolean): { bad: number; total: number } | null {
  const [record, setRecord] = useState<{ bad: number; total: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    getBenchmark().then(
      (report) => {
        const cell = report.heldOut.confusion?.insufficient;
        const total = cell ? cell.good + cell.bad : 0;
        if (live && cell && total > 0) setRecord({ bad: cell.bad, total });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [enabled]);
  return enabled ? record : null;
}

function HeroExample({ items }: { items: BoardItem[] }) {
  const picks = pickShowcase(items);
  if (!picks.length) {
    return (
      <div className="hero-aside" aria-hidden="true">
        <div className="skeleton receipt-skeleton" />
      </div>
    );
  }
  return (
    <div className="hero-aside">
      <LiveReceipt items={picks} />
    </div>
  );
}

const STEPS = ["Quoting the buy and the instant sell", "Reading pool trades and holders", "Scoring the market"];

function LoadingResult({ quote, slow, onCancel }: { quote: QuoteResponse | null; slow: boolean; onCancel: () => void }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const ids = [window.setTimeout(() => setStep(1), 900), window.setTimeout(() => setStep(2), 2600)];
    return () => ids.forEach((i) => window.clearTimeout(i));
  }, []);
  const main = quote?.roundTrips?.find((t) => t.multiplier === 1);
  const current = main ? Math.max(step, 1) : step;
  return (
    <div className="loading-result" aria-busy="true">
      <div className="loading-side">
        <div className="skeleton sk-title" />
        <ol className="steps">
          {STEPS.map((label, i) => (
            <li key={label} className={i < current ? "is-done" : i === current ? "is-active" : ""}>
              {label}
            </li>
          ))}
        </ol>
        <div className="loading-drain" aria-hidden="true" />
        {slow && (
          <p className="status-line">
            Taking longer than usual.{" "}
            <button type="button" className="buy-text" onClick={onCancel}>Cancel</button>
          </p>
        )}
      </div>
      <div className="result-receipt">
        {main ? (
          <ExitReceipt inUsd={main.inUsd} outUsd={main.outUsd} verdict="insufficient" caption="Exit quoted. The verdict follows in a moment." />
        ) : (
          <div className="skeleton receipt-skeleton" />
        )}
      </div>
    </div>
  );
}

function StalledResult({ quote, onRetry }: { quote: QuoteResponse | null; onRetry: () => void }) {
  const main = quote?.roundTrips?.find((t) => t.multiplier === 1);
  return (
    <div className="loading-result">
      <div className="loading-side">
        <p className="status-line">
          No verdict yet.{" "}
          <button type="button" className="buy-text" onClick={onRetry}>Retry</button>
        </p>
      </div>
      {main && (
        <div className="result-receipt">
          <ExitReceipt inUsd={main.inUsd} outUsd={main.outUsd} verdict="insufficient" />
        </div>
      )}
    </div>
  );
}

const differences: { title: string; body: string }[] = [
  { title: "Safe exit size", body: "The largest trade that loses 5% or less on the way out." },
  { title: "One named reason", body: "Each verdict names the check that decided it, with its threshold and data source." },
  { title: "Re-quoted at signing", body: "Buying through Checkify fetches a fresh Jupiter quote before your wallet opens." },
];

function Differences({ items }: { items: BoardItem[] }) {
  const demo = pickSliderToken(showcaseItems(items));
  const first = demo?.curve[0];
  const last = demo?.curve[demo.curve.length - 1];
  const at = (p: { inUsd: number; lossPct: number }) => backUsd(p.inUsd * (1 - Math.max(p.lossPct, 0) / 100), p.inUsd);
  return (
    <section className={`diff${demo ? "" : " no-demo"}`} aria-labelledby="diff-title">
      <div className="diff-copy">
        <h2 id="diff-title" className="diff-title">Same token. Different size. Different exit.</h2>
        <p className="diff-lede">
          {demo && first && last && first !== last
            ? `${tokenSymbol(demo.symbol, demo.mint)}, checked ${timeAgo(demo.checkedAt)}: ${usd(first.inUsd)} in returned ${at(first)}, ${usd(last.inUsd)} in returned ${at(last)}. Drag the size and watch what comes back.`
            : "The same token can be fine at $250 and a trap at $1,500."}
        </p>
        <ul className="diff-list">
          {differences.map((d, i) => (
            <li key={d.title}>
              <span className="diff-num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              <span>
                <strong>{d.title}</strong> {d.body}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {demo && <SizeSlider item={demo} />}
    </section>
  );
}