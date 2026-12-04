import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckError, checkToken, examples, getBoard, usingMocks, type BoardItem, type CheckResponse } from "../api.ts";
import { BoardList } from "../components/BoardList.tsx";
import { ShareCard } from "../components/ShareCard.tsx";
import { ExitTest } from "../components/ExitTest.tsx";
import { InsiderPanel } from "../components/InsiderPanel.tsx";
import { Signals } from "../components/Signals.tsx";
import { WalletChart } from "../components/WalletChart.tsx";
import { BuyLink } from "../components/BuyLink.tsx";
import { defaultPolicy, type Status } from "@checkify/core";
import { duration, shortAddress, signalLabel, utcStamp, verdictLabel, verdictSummary } from "../format.ts";

const DEFAULT_SIZE = 500;

function readQuery(): { mint: string; size: number } {
  const query = window.location.hash.split("?")[1] ?? "";
  const params = new URLSearchParams(query);
  const size = Number(params.get("size"));
  return { mint: params.get("mint") ?? "", size: Number.isFinite(size) && size > 0 ? size : DEFAULT_SIZE };
}

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; result: CheckResponse; requestedSize: number };

export function CheckPage() {
  const initial = readQuery();
  const [mint, setMint] = useState(initial.mint);
  const [size, setSize] = useState(String(initial.size));
  const [state, setState] = useState<State>({ kind: "idle" });
  const [recent, setRecent] = useState<BoardItem[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    let live = true;
    getBoard("all", 3).then((b) => live && setRecent(b.items), () => {});
    return () => {
      live = false;
    };
  }, []);

  async function run(nextMint: string, nextSize: number) {
    const id = ++requestId.current;
    setState({ kind: "loading" });
    window.history.replaceState(null, "", `#/?mint=${encodeURIComponent(nextMint)}&size=${nextSize}`);
    try {
      const result = await checkToken(nextMint, nextSize);
      if (id !== requestId.current) return;
      setState({ kind: "done", result, requestedSize: nextSize });
      requestAnimationFrame(() => resultRef.current?.focus());
    } catch (err) {
      if (id !== requestId.current) return;
      setState({ kind: "error", message: err instanceof CheckError ? err.message : "Something went wrong while checking this token." });
    }
  }

  useEffect(() => {
    if (initial.mint) void run(initial.mint, initial.size);
    const onHash = () => {
      const next = readQuery();
      if (!next.mint) return;
      setMint(next.mint);
      setSize(String(next.size));
      void run(next.mint, next.size);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(mint.trim(), Number(size));
  }

  return (
    <>
      <section className="intro" aria-labelledby="intro-title">
        <h1 id="intro-title">Is this market real, and what does it cost to get out?</h1>
        <p>
          Paste a Solana token mint. Checkify quotes a buy and an immediate sell at your size, then tests the trades, pools
          and holders behind the price.
        </p>
      </section>

      <form className="ticket" onSubmit={onSubmit} aria-label="Check a token">
        <div className="field field-mint">
          <label htmlFor="mint">Token mint</label>
          <input
            id="mint"
            name="mint"
            value={mint}
            onChange={(e) => setMint(e.target.value)}
            placeholder="e.g. JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"
            autoComplete="off"
            spellCheck={false}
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
              aria-describedby="size-unit"
              required
            />
            <span id="size-unit" className="unit">USD</span>
          </div>
        </div>
        <button type="submit" className="primary" disabled={state.kind === "loading"}>
          {state.kind === "loading" ? "Checking" : "Check market"}
        </button>
      </form>

      <div className="examples">
        <span id="examples-label">{usingMocks ? "Recorded examples" : "Examples"}</span>
        <ul aria-labelledby="examples-label">
          {examples.map((ex) => (
            <li key={ex.mint}>
              <button
                type="button"
                className="chip"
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

      <ul className="trust-line" aria-label="What Checkify does with your wallet">
        <li>Free, no wallet or sign-up needed</li>
        <li>Never holds your funds</li>
        <li><a href="#/safety">How Checkify stays safe</a></li>
      </ul>

      {recent.length > 0 && state.kind !== "done" && state.kind !== "loading" && (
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
        {state.kind === "loading" && (
          <div className="skeleton-result" aria-busy="true">
            <p className="status-line">Quoting the round trip and reading pool trades. This takes a few seconds.</p>
            <div className="skeleton sk-title" />
            <div className="skeleton sk-line" />
            <div className="skeleton sk-bar" />
            <div className="sk-grid">
              <div className="skeleton sk-card" />
              <div className="skeleton sk-card" />
            </div>
          </div>
        )}
        {state.kind === "error" && <p className="error-line" role="alert">{state.message}</p>}
      </div>

      {state.kind === "done" && (
        <div className="result" ref={resultRef} tabIndex={-1} aria-label="Check result">
          <Result result={state.result} requestedSize={state.requestedSize} />
        </div>
      )}
    </>
  );
}

function Result({ result, requestedSize }: { result: CheckResponse; requestedSize: number }) {
  const worst: Record<CheckResponse["verdict"], Status | null> = { holds: null, caution: "caution", fails: "fail", insufficient: "insufficient" };
  const decidedBy = result.signals.filter((s) => s.status === worst[result.verdict] && !defaultPolicy.contextOnlySignals.includes(s.id));
  const name = result.token ? `${result.token.name} (${result.token.symbol.replace(/^\$/, "")})` : shortAddress(result.mint);
  return (
    <>
      {usingMocks && requestedSize !== result.sizeUsd && (
        <p className="notice">
          Demo mode shows recorded quotes for {result.sizeUsd.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}. Live
          checks at your size start once the API is deployed.
        </p>
      )}

      <section className={`verdict verdict-${result.verdict}`} aria-labelledby="verdict-title">
        <div className="verdict-head">
          <p className="token-name">{name}</p>
          <h2 id="verdict-title">{verdictLabel[result.verdict]}</h2>
          <p className="verdict-summary">{verdictSummary[result.verdict]}</p>
          {decidedBy.length > 0 && (
            <p className="verdict-cause">Decided by: {decidedBy.map((s) => signalLabel[s.id]).join(", ")}</p>
          )}
        </div>
        <dl className="verdict-meta">
          <div>
            <dt>Confidence</dt>
            <dd>{result.confidence[0]!.toUpperCase() + result.confidence.slice(1)}</dd>
          </div>
          <div>
            <dt>Checked</dt>
            <dd><time dateTime={result.asOf}>{utcStamp(result.asOf)}</time></dd>
          </div>
          <div>
            <dt>Mint</dt>
            <dd className="mono-ish" title={result.mint}>{shortAddress(result.mint)}</dd>
          </div>
        </dl>
      </section>

      <ShareCard result={result} requestedSize={requestedSize} reason={decidedBy[0]?.reason.split(/(?<=\.)\s/)[0] ?? null} />

      <ExitTest roundTrips={result.roundTrips} sizeUsd={result.sizeUsd} />

      <p className="sample-line">
        Sample: {result.sample.trades.toLocaleString("en-US")} trades over {duration(result.sample.spanMinutes)} from{" "}
        {result.sample.wallets.toLocaleString("en-US")} wallets. Engine {result.engineVersion}, policy {result.policyVersion}.
      </p>

      <InsiderPanel insider={result.insider} bundle={result.signals.find((s) => s.id === "launch_bundle")} />

      <Signals signals={result.signals} />

      <WalletChart trades={result.trades ?? null} />

      <BuyLink mint={result.mint} verdict={result.verdict} sizeUsd={requestedSize} />
    </>
  );
}
