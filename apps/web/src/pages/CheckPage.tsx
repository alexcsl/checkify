import { useEffect, useRef, useState, type FormEvent } from "react";
import { CHECK_TIMEOUT_MS, CheckError, checkToken, getBenchmark, getBoard, getQuote, isMint, resolveToken, swapAvailable, usingMocks, type BoardItem, type CheckResponse, type QuoteResponse, type ResolveMatch } from "../api.ts";
import { LiveReceipt, pickShowcase } from "../components/LiveReceipt.tsx";
import { Mark } from "../components/Mark.tsx";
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
import { ExitCurve, type CurveReading } from "../components/ExitCurve.tsx";
import { CoinGeckoCredit, MarketStrip } from "../components/MarketStrip.tsx";
import { Term } from "../components/Term.tsx";
import { useWallets } from "../wallet.ts";
import { defaultPolicy, safeExitSize, type RoundTrip, type SafeExitSize, type Signal, type Status } from "@checkify/core";
import { FEE_BPS, MIN_SIZE_USD, confidenceNote, duration, feeUsd, isQuoted, marketFacts, parseSize, reasonLine, roundDownSig, shortAddress, signalOrder, sizeError, terms, timeAgo, tokenSymbol, unshowable, usd, usdCompact, utcStamp, verdictLabel, verdictNote } from "../format.ts";
import { historyAction, resultHash } from "../route.ts";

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
  | { kind: "loading"; mint: string; label: string | null; quote: QuoteResponse | null; startedAt: number; slow: boolean }
  | { kind: "resolving"; query: string }
  | { kind: "pick"; query: string; matches: ResolveMatch[]; size: number }
  | { kind: "error"; message: string; field: "mint" | "size" }
  | { kind: "stalled"; mint: string; size: number; quote: QuoteResponse | null }
  | { kind: "done"; result: CheckResponse; requestedSize: number };

const LINK_PATTERN = /^(https?:\/\/|www\.)|\b(pump\.fun|dexscreener\.com|birdeye\.so|geckoterminal\.com|solscan\.io|jup\.ag)\b/i;

type TryToken = { mint: string; symbol: string; note: string; size?: number };

const STATIC_TRY: TryToken[] = [
  { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", note: "Deep pool, a clean pass" },
  { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", note: "Large memecoin" },
  { mint: "Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8", symbol: "SPCXx", note: "Tokenized SpaceX stock" },
];

/** A failing token from the live board leads the examples, so one click shows a real trap. */
function tryTokens(board: BoardItem[]): TryToken[] {
  const fails = board.filter((b) => b.verdict === "fails" && !unshowable(b)).sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt));
  const trap = fails.find((b) => b.reasonSignal === "exit_test" && b.exitLossPct !== null && b.exitLossPct >= 10 && b.exitLossPct <= 80) ?? fails[0];
  const live: TryToken[] = trap
    ? [{ mint: trap.mint, symbol: tokenSymbol(trap.symbol, trap.mint), note: trap.reasonSignal === "exit_test" ? "Failed recently: thin pool" : "Failed recently", size: trap.sizeUsd }]
    : [];
  return [...live, ...STATIC_TRY.filter((t) => t.mint !== trap?.mint)];
}

const canPaste = typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";

export function CheckPage() {
  const initial = readQuery();
  const [mint, setMint] = useState(initial.mint);
  const [size, setSize] = useState(String(initial.size));
  const [state, setState] = useState<State>({ kind: "idle" });
  const [board, setBoard] = useState<BoardItem[]>([]);
  const [boardFailed, setBoardFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const heroPicks = boardFailed ? [] : pickShowcase(board);
  const heroMints = new Set(heroPicks.map((p) => p.mint));
  const recent = board.filter((b) => b.confidence !== "low" && !heroMints.has(b.mint) && !unshowable(b)).slice(0, 3);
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

  async function run(nextMint: string, nextSize: number, label: string | null = null, userInitiated = true) {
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
    setSize(String(nextSize));
    setState({ kind: "loading", mint: nextMint, label, quote: null, startedAt, slow: false });
    window.scrollTo(0, 0);
    const target = resultHash(nextMint, nextSize);
    const action = historyAction(window.location.hash, target, userInitiated);
    if (action === "push") window.history.pushState(null, "", target);
    else if (action === "replace") window.history.replaceState(null, "", target);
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
    if (initial.mint) void run(initial.mint, initial.size, null, false);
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
      void run(next.mint, next.size, null, false);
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
        return run(found.mint, nextSize, isMint(query) ? null : query.replace(/^\$/, ""));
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
    void submit(mint, parseSize(size));
  }

  async function paste() {
    const field = document.getElementById("mint");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return field?.focus();
      setMint(text);
      if (isMint(text) || LINK_PATTERN.test(text)) void submit(text, parseSize(size) || DEFAULT_SIZE);
      else field?.focus();
    } catch {
      field?.focus();
    }
  }

  function edit() {
    setEditing(true);
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
      document.getElementById("mint")?.focus({ preventScroll: true });
    });
  }

  const busy = state.kind === "loading" || state.kind === "resolving";
  const mintInvalid = state.kind === "error" && state.field === "mint";
  const sizeInvalid = state.kind === "error" && state.field === "size";
  const collapsed = (state.kind === "done" || state.kind === "loading") && !editing;
  const idle = state.kind === "idle";
  const showExtras = idle || state.kind === "error";

  return (
    <>
      <div className={`hero${idle ? "" : " is-compact"}`}>
        <div className="hero-main">
          {idle && (
            <section className="intro" aria-labelledby="intro-title">
              <h1 id="intro-title">See your exit before you buy.</h1>
              <p>
                Charts show what the last trade paid. Checkify quotes what you'd get back selling now, and checks the market behind it with
                CoinGecko onchain data.
              </p>
            </section>
          )}

          <div className={`tray ticket-tray${collapsed ? " is-collapsed" : ""}`}>
            <form id="check-form" className="ticket" onSubmit={onSubmit} aria-label="Check a token">
              <div className="field field-mint">
                <label htmlFor="mint">Token</label>
                <div className="mint-input">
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
                      void submit(pasted, parseSize(size) || DEFAULT_SIZE);
                    }}
                    placeholder="Address, link or $TICKER"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={mintInvalid || undefined}
                    aria-describedby={mintInvalid ? "check-error" : undefined}
                    required
                  />
                  {canPaste && !mint && (
                    <button type="button" className="paste-btn" onClick={() => void paste()}>
                      Paste
                    </button>
                  )}
                </div>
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
                    onChange={(e) => setSize(e.target.value)}
                    aria-invalid={sizeInvalid || undefined}
                    aria-describedby={sizeInvalid ? "size-unit check-error" : "size-unit"}
                    required
                  />
                  <span id="size-unit" className="unit">USD</span>
                </div>
              </div>
              <button type="submit" className="primary" disabled={busy}>
                {state.kind === "resolving" ? "Finding token" : state.kind === "loading" ? "Checking" : "Check exit"}
              </button>
            </form>
          </div>

          {state.kind === "error" && (
            <p id="check-error" className="error-line field-error" role="alert">
              {state.message}
            </p>
          )}

          {(showExtras || editing) && (
            <>
              <p className="try">
                Try{" "}
                {tryTokens(boardFailed ? [] : board).map((ex, i, all) => (
                  <span key={ex.mint}>
                    <button
                      type="button"
                      className="try-link"
                      title={ex.note}
                      onClick={() => {
                        setMint(ex.mint);
                        void run(ex.mint, ex.size ?? (parseSize(size) || DEFAULT_SIZE), ex.symbol);
                      }}
                    >
                      {ex.symbol}
                      <span className="sr-only">, {ex.note}</span>
                    </button>
                    {i < all.length - 1 ? ", " : ""}
                  </span>
                ))}
              </p>
              <p className="hero-meta">
                <span>
                  Free, no wallet needed. <a href="#/safety">We never hold funds.</a>
                </span>
                <span className="hero-credit">
                  <CoinGeckoCredit />
                </span>
              </p>
            </>
          )}
        </div>
        {idle && !boardFailed && <HeroExample picks={heroPicks} loaded={board.length > 0} />}
      </div>

      {recent.length > 0 && showExtras && (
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
              void run(item.mint, item.sizeUsd, tokenSymbol(item.symbol, item.mint));
            }}
          />
        </section>
      )}

      <div aria-live="polite">
        {state.kind === "loading" && <LoadingResult label={state.label ?? shortAddress(state.mint)} quote={state.quote} size={parseSize(size) || DEFAULT_SIZE} slow={state.slow} onCancel={() => abortRef.current?.abort()} />}
        {state.kind === "resolving" && <p className="status-line">Finding {state.query.length > 48 ? `${state.query.slice(0, 45)}...` : state.query}.</p>}
        {state.kind === "stalled" && <StalledResult quote={state.quote} size={state.size} onRetry={() => void run(state.mint, state.size)} />}
      </div>

      {state.kind === "pick" && (
        <div className="pick" ref={pickRef} tabIndex={-1} role="region" aria-labelledby="pick-title">
          <h2 id="pick-title" className="subsection-title">
            {state.matches.length} tokens match &ldquo;{state.query}&rdquo;. Pick the address you expect.
          </h2>
          <ul className="pick-list">
            {state.matches.map((m) => (
              <li key={m.mint}>
                <button
                  type="button"
                  className="pick-item"
                  onClick={() => {
                    setMint(m.mint);
                    void run(m.mint, state.size, m.symbol ? m.symbol.replace(/^\$/, "") : null);
                  }}
                >
                  <span className="pick-symbol">{m.symbol ? m.symbol.replace(/^\$/, "") : shortAddress(m.mint)}</span>
                  {m.name && m.name.toLowerCase() !== (m.symbol ?? "").replace(/^\$/, "").toLowerCase() && <span className="pick-name">{m.name}</span>}
                  <span className="pick-meta">
                    {[m.listed ? "Listed on CoinGecko" : null, m.reserveUsd !== null ? `${usdCompact(m.reserveUsd)} in pool` : null, m.dex, shortAddress(m.mint)].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {state.kind === "done" && (
        <div className="result" ref={resultRef} tabIndex={-1} aria-label="Check result">
          <Result
            result={state.result}
            requestedSize={state.requestedSize}
            onRecheck={() => void run(state.result.mint, state.requestedSize, null, false)}
            onCheckSize={(next) => void run(state.result.mint, next)}
            onNewCheck={newCheck}
            onEdit={edit}
          />
        </div>
      )}
    </>
  );
}

const contextOnly = new Set(defaultPolicy.contextOnlySignals);
const statusRank: Record<Status, number> = { fail: 0, caution: 1, insufficient: 2, pass: 3 };

function Result({
  result, requestedSize, onRecheck, onCheckSize, onNewCheck, onEdit,
}: {
  result: CheckResponse;
  requestedSize: number;
  onRecheck: () => void;
  onCheckSize: (sizeUsd: number) => void;
  onNewCheck: () => void;
  onEdit: () => void;
}) {
  const flagged: Signal[] = result.signals
    .filter((s) => !contextOnly.has(s.id) && (s.status === "fail" || s.status === "caution" || (s.status === "insufficient" && result.verdict === "insufficient")))
    .sort((a, b) => statusRank[a.status] - statusRank[b.status] || signalOrder.indexOf(a.id) - signalOrder.indexOf(b.id));
  const note = flagged.length === 0 || result.verdict === "insufficient" ? verdictNote(result.verdict, requestedSize) : null;
  const exitStatus = result.signals.find((s) => s.id === "exit_test")?.status;
  const canBuy = (result.verdict === "holds" || result.verdict === "caution") && (exitStatus === "pass" || exitStatus === "caution");
  const wallets = useWallets();
  const direct = !swapAvailable || wallets.length === 0;
  const [buyOpen, setBuyOpen] = useState(false);
  const unverified = useUnverifiedRecord(result.verdict === "insufficient");
  const main = result.roundTrips?.find((r) => r.multiplier === 1);
  const safe = safeExitSize(result.roundTrips, defaultPolicy.exitLossPct1x.pass);
  const heroRef = useRef<HTMLElement>(null);
  const share = useShareCard({ result, requestedSize, reason: flagged[0]?.reason.split(/(?<=\.)\s/)[0] ?? null });
  const symbol = tokenSymbol(result.token?.symbol, result.mint);
  const buyHref = `https://jup.ag/swap/USDC-${result.mint}`;
  const [reading, setReading] = useState<CurveReading | null>(null);
  const reserveUsd = marketFacts(result.signals, result.insider).reserveUsd;
  const smallest = [...(result.roundTrips ?? [])].sort((a, b) => a.inUsd - b.inUsd)[0];
  const unsellable = reserveUsd === 0 || (smallest !== undefined && isQuoted(smallest) && smallest.outUsd < 0.01);
  const buyClass = result.verdict === "caution" ? "secondary receipt-buy" : "primary receipt-buy";
  const confidence = confidenceNote(result.confidence, result.signals, result.sample);

  useEffect(() => {
    document.documentElement.dataset.verdict = result.verdict;
    return () => {
      delete document.documentElement.dataset.verdict;
    };
  }, [result.verdict]);
  useEffect(() => {
    const previous = document.title;
    document.title = `${symbol}: ${verdictLabel[result.verdict]} | Checkify`;
    return () => {
      document.title = previous;
    };
  }, [symbol, result.verdict]);
  useEffect(() => {
    setBuyOpen(false);
    setReading(null);
  }, [result]);

  function goToBuy() {
    const el = document.getElementById("receipt-buy");
    if (!el) return;
    if (!direct) setBuyOpen(true);
    el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
    el.focus({ preventScroll: true });
  }

  const buyOff =
    result.verdict === "fails"
      ? "Buying is off: this market failed."
      : result.verdict === "insufficient"
        ? "Buying is off: not verified."
        : "Buying is off: the exit at this size did not pass.";

  return (
    <>
      <StickySummary
        target={heroRef}
        symbol={symbol}
        verdict={result.verdict}
        inUsd={main?.inUsd ?? null}
        outUsd={main?.outUsd ?? null}
        noRoute={main?.sellLimit === "exceeds_depth"}
        safeText={!safe ? null : safe.kind === "below" ? "none" : safe.kind === "above" ? `over ${usd(safe.usd)}` : `about ${usd(roundDownSig(safe.usd))}`}
        buyLabel={canBuy ? `Buy ${usd(requestedSize)}` : null}
        onBuy={goToBuy}
        onNewCheck={onNewCheck}
      />
      {usingMocks && requestedSize !== result.sizeUsd && (
        <p className="notice">This preview shows recorded quotes for {usd(result.sizeUsd)}, not your size.</p>
      )}

      <section ref={heroRef} className={`verdict result-hero verdict-${result.verdict}`} aria-labelledby="verdict-title">
        <div className="verdict-side">
          <div className="verdict-head">
            <TokenIdentity token={result.token} mint={result.mint} />
            <h2 id="verdict-title">{verdictLabel[result.verdict]}</h2>
          </div>
          <div className="verdict-why">
            {result.verdict !== "insufficient" && flagged.length > 0 && (
              <ul className="reasons" aria-label="Why">
                {flagged.map((s) => (
                  <li key={s.id} className={`reason status-${s.status}`}>
                    {reasonLine(s, result.roundTrips)}
                  </li>
                ))}
              </ul>
            )}
            {note && <p className="verdict-note">{note}</p>}
            {result.verdict === "insufficient" && flagged.length > 0 && (
              <ul className="reasons" aria-label="Missing">
                {flagged.map((s) => (
                  <li key={s.id} className={`reason status-${s.status}`}>
                    {reasonLine(s, result.roundTrips)}
                  </li>
                ))}
              </ul>
            )}
            {unverified && (
              <p className="verdict-note">
                {unverified.bad} of {unverified.total} unverified tokens went bad within a day.
              </p>
            )}
          </div>
          <div className="verdict-body">
            <SafeSize safe={safe} trips={result.roundTrips} requestedSize={requestedSize} onCheckSize={onCheckSize} unsellable={unsellable} actions={result.verdict !== "fails"} />
            <p className="verdict-meta">
              <span>
                Checked <time dateTime={result.asOf} title={utcStamp(result.asOf)}>{timeAgo(result.asOf)}</time>.
                {confidence && <> {confidence}</>}
              </span>
              <button type="button" className="mini-btn" onClick={onRecheck}>Re-check</button>
              <button type="button" className="mini-btn" onClick={onEdit} aria-controls="check-form">
                Edit<span className="sr-only"> token or size</span>
              </button>
            </p>
          </div>
        </div>
        {main ? (
          <div className="result-receipt">
              <ExitReceipt
                inUsd={reading?.inUsd ?? main.inUsd}
                outUsd={reading ? reading.outUsd : main.outUsd}
                approx={reading !== null && !reading.quoted}
                verdict={result.verdict}
                chart={<ExitCurve points={curveOf(result.roundTrips)} sizeUsd={main.inUsd} safe={safe} onScrub={setReading} verdict={result.verdict} />}
              >
                {canBuy ? (
                  <div className="receipt-actions">
                    {direct ? (
                      <>
                        <a id="receipt-buy" className={buyClass} href={buyHref} target="_blank" rel="noreferrer">
                          Buy {usd(requestedSize)} on Jupiter
                          <span className="sr-only"> (opens jup.ag in a new tab)</span>
                        </a>
                        <p className="fee-note">No wallet found here. Jupiter quotes again before you sign.</p>
                      </>
                    ) : (
                      <>
                        <button
                          id="receipt-buy"
                          type="button"
                          className={buyClass}
                          aria-expanded={buyOpen}
                          aria-controls="buy"
                          onClick={() => setBuyOpen((o) => !o)}
                        >
                          Buy {usd(requestedSize)}
                        </button>
                        <p className="fee-note">
                          Amounts are before fees. {FEE_BPS / 100}% Checkify fee: {feeUsd(requestedSize)}.
                        </p>
                        {buyOpen && <BuyLink mint={result.mint} verdict={result.verdict} sizeUsd={requestedSize} />}
                      </>
                    )}
                  </div>
                ) : (
                  <p className="receipt-off">{buyOff}</p>
                )}
              </ExitReceipt>
            <ShareTriggers share={share} />
          </div>
        ) : (
          <div className="result-receipt">
            <p className="receipt-off">No quote at {usd(requestedSize)}. Try a smaller size.</p>
            <ShareTriggers share={share} />
          </div>
        )}
      </section>

      <MarketStrip result={result} />
      <SharePanel share={share} />

      <div className="result-panels">
        <Signals signals={result.signals} roundTrips={result.roundTrips} />
        <ExitTest roundTrips={result.roundTrips} sizeUsd={result.sizeUsd} />
        {!usingMocks && <ExitHistory mint={result.mint} sizeUsd={result.sizeUsd} refreshKey={result.asOf} />}
        <details className="panel more-details">
          <summary>
            <span className="section-title">Holders, launch and wallets</span>
            <span className="more-hint">For context</span>
          </summary>
          <div className="more-body">
            <InsiderPanel insider={result.insider} bundle={result.signals.find((s) => s.id === "launch_bundle")} />
            <WalletChart trades={result.trades ?? null} />
          </div>
        </details>
      </div>

      <p className="result-meta">
        <span>
          Sample: {result.sample.trades.toLocaleString("en-US")} trades, {result.sample.wallets.toLocaleString("en-US")} wallets,{" "}
          {duration(result.sample.spanMinutes)}
        </span>
        <span title={`Engine ${result.engineVersion}`}>Rules updated {rulesDate(result.policyVersion)}</span>
        <span>Sources: CoinGecko, Jupiter, Solana RPC</span>
        <a href={`#/compare?a=${encodeURIComponent(result.mint)}&size=${result.sizeUsd}`}>Compare tokens</a>
      </p>
    </>
  );
}

/** "2026-12-13" as "13 Dec". Other version strings pass through. */
function rulesDate(version: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(version)) return version;
  return new Date(`${version}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function curveOf(trips: RoundTrip[] | null) {
  return [...(trips ?? [])].sort((a, b) => a.inUsd - b.inUsd).map((r) => ({ inUsd: r.inUsd, lossPct: r.lossPct, outUsd: r.outUsd }));
}

function TokenIdentity({ token, mint }: { token: CheckResponse["token"]; mint: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const symbol = tokenSymbol(token?.symbol, mint);
  const name = token?.name && token.name.toLowerCase() !== symbol.toLowerCase() ? token.name : null;
  useEffect(() => {
    if (copied === "idle") return;
    const id = window.setTimeout(() => setCopied("idle"), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(mint);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }
  return (
    <div className="token-id">
      <p className="token-line">
        <span className="token-symbol">{symbol}</span>
        {name && <span className="token-fullname">{name}</span>}
      </p>
      <p className="token-mint">
        <code title={mint}>{shortAddress(mint)}</code>
        <button type="button" className="mini-btn" onClick={() => void copy()}>
          {copied === "done" ? "Copied" : "Copy"}
          <span className="sr-only"> token address</span>
        </button>
        <a className="mini-btn" href={`https://solscan.io/token/${mint}`} target="_blank" rel="noreferrer">
          Solscan<span className="sr-only"> (opens in a new tab)</span>
        </a>
        <span className="sr-only" role="status">{copied === "done" ? "Address copied." : copied === "failed" ? "Could not copy." : ""}</span>
      </p>
    </div>
  );
}

function SafeSize({
  safe, trips, requestedSize, onCheckSize, unsellable, actions,
}: {
  safe: SafeExitSize | null;
  trips: RoundTrip[] | null;
  requestedSize: number;
  onCheckSize: (sizeUsd: number) => void;
  unsellable: boolean;
  actions: boolean;
}) {
  if (!safe) return null;
  const label = <Term label="Safe exit size" text={terms.safeExit} />;
  const action = (sizeUsd: number, text: string) =>
    actions ? <button type="button" className="buy-text safe-action" onClick={() => onCheckSize(sizeUsd)}>{text}</button> : null;
  if (unsellable) {
    return (
      <div className="safe is-none">
        <p className="safe-label">{label}</p>
        <p className="safe-value">None</p>
        <p className="safe-note">Can't be sold right now.</p>
      </div>
    );
  }
  if (safe.kind === "below") {
    const smaller = Math.max(MIN_SIZE_USD, roundDownSig(safe.usd / 2.5));
    const noRoute = trips?.some((r) => r.inUsd === safe.usd && r.sellLimit === "exceeds_depth");
    return (
      <div className="safe is-none">
        <p className="safe-label">{label}</p>
        <p className="safe-value">None</p>
        <p className="safe-note">{noRoute ? `Even ${usd(safe.usd)} has no single sell route.` : `Even ${usd(safe.usd)} loses over ${safe.maxLossPct}%.`}</p>
        {smaller < safe.usd && action(smaller, `Try ${usd(smaller)}`)}
      </div>
    );
  }
  if (safe.kind === "above") {
    return (
      <div className="safe">
        <p className="safe-label">{label}</p>
        <p className="safe-value">Over {usd(safe.usd)}</p>
        <p className="safe-note">Every quoted size loses {safe.maxLossPct}% or less.</p>
      </div>
    );
  }
  const rounded = roundDownSig(safe.usd);
  return (
    <div className="safe">
      <p className="safe-label">{label}</p>
      <p className="safe-value">About {usd(rounded)}</p>
      <p className="safe-note">
        {requestedSize > safe.usd ? `Your ${usd(requestedSize)} is past it.` : `Above that, you lose over ${safe.maxLossPct}%.`}
      </p>
      {rounded >= MIN_SIZE_USD && rounded !== requestedSize && action(rounded, `Check ${usd(rounded)}`)}
    </div>
  );
}

/** Kept for pages that still import it. Primary buttons carry their label only. */
export function ArrowIcon(): null {
  return null;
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

function HeroExample({ picks, loaded }: { picks: ReturnType<typeof pickShowcase>; loaded: boolean }) {
  if (!picks.length) {
    if (loaded) return null;
    return (
      <div className="hero-aside" aria-hidden="true">
        <PendingReceipt size={DEFAULT_SIZE} />
      </div>
    );
  }
  return (
    <div className="hero-aside">
      <LiveReceipt items={picks} />
    </div>
  );
}

/** The receipt frame before a quote arrives: the stake is known, the return is not. */
function PendingReceipt({ size, label }: { size: number; label?: string }) {
  return (
    <figure className="receipt receipt-large receipt-pending" aria-label={label}>
      <div className="receipt-amounts">
        <div>
          <span className="receipt-label">You put in</span>
          <span className="receipt-value">{usd(size)}</span>
        </div>
        <svg className="receipt-arrow" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M4 12h15m-5-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div>
          <span className="receipt-label">You get back</span>
          <span className="receipt-value receipt-value-pending" />
        </div>
      </div>
      <div className="receipt-bar is-pending" />
      <p className="receipt-foot">Quoting a buy and an instant sell.</p>
      <div className="skeleton curve-skeleton" />
    </figure>
  );
}

const STEPS = ["Quoting buy and sell", "Reading trades and holders", "Deciding"];

function LoadingResult({ label, quote, size, slow, onCancel }: { label: string; quote: QuoteResponse | null; size: number; slow: boolean; onCancel: () => void }) {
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
        <p className="loading-token">
          <span className="token-symbol">{label}</span>
          <span className="loading-size">at {usd(size)}</span>
        </p>
        <ol className="steps">
          {STEPS.map((text, i) => (
            <li key={text} className={i < current ? "is-done" : i === current ? "is-active" : ""}>
              {text}
            </li>
          ))}
        </ol>
        {slow && (
          <p className="status-line">
            Taking longer than usual.{" "}
            <button type="button" className="buy-text" onClick={onCancel}>Cancel</button>
          </p>
        )}
      </div>
      <div className="result-receipt">
        {main ? (
          <ExitReceipt
            inUsd={main.inUsd}
            outUsd={main.outUsd}
            verdict="insufficient"
            caption="Price is in. Verdict next."
            chart={<ExitCurve points={curveOf(quote!.roundTrips)} sizeUsd={main.inUsd} safe={safeExitSize(quote!.roundTrips, defaultPolicy.exitLossPct1x.pass)} verdict="insufficient" />}
          />
        ) : (
          <PendingReceipt size={size} label={`Quoting ${usd(size)}`} />
        )}
      </div>
    </div>
  );
}

function StalledResult({ quote, size, onRetry }: { quote: QuoteResponse | null; size: number; onRetry: () => void }) {
  const main = quote?.roundTrips?.find((t) => t.multiplier === 1);
  return (
    <div className="loading-result">
      <div className="loading-side">
        <p className="status-line">
          No verdict yet.{main ? " The quote still stands." : ""}{" "}
          <button type="button" className="buy-text" onClick={onRetry}>Retry</button>
        </p>
      </div>
      {main && (
        <div className="result-receipt">
          <ExitReceipt
            inUsd={main.inUsd}
            outUsd={main.outUsd}
            verdict="insufficient"
            chart={<ExitCurve points={curveOf(quote!.roundTrips)} sizeUsd={main.inUsd} safe={safeExitSize(quote!.roundTrips, defaultPolicy.exitLossPct1x.pass)} verdict="insufficient" />}
          />
        </div>
      )}
      {!main && <p className="sr-only">No quote at {usd(size)}.</p>}
    </div>
  );
}
