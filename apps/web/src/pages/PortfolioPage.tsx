import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { CheckError, getPortfolio, isBaseAsset, portfolioAvailable, type PortfolioResponse, type PortfolioRow } from "../api.ts";
import { SellPanel } from "../components/SellPanel.tsx";
import { backUsd, lossTone, signedPct, shortAddress, usd, utcStamp, verdictLabel } from "../format.ts";
import { classifyFailure, connectWallet, useWallets } from "../wallet.ts";

type State =
  | { kind: "idle" }
  | { kind: "loading"; owner: string }
  | { kind: "error"; message: string; owner: string }
  | { kind: "done"; result: PortfolioResponse };

function readOwner(): string {
  const query = window.location.hash.split("?")[1] ?? "";
  return new URLSearchParams(query).get("owner") ?? "";
}

function amountText(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : n >= 1 ? 2 : 6 });
}

function money(n: number): string {
  return n > 0 && n < 0.01 ? "<$0.01" : usd(n);
}

const SAMPLE_WALLETS: { label: string; address: string }[] = [
  { label: "Stock holder", address: "5HmfQs7eve8GSECKH7s6KS4PyLWDQZRp1hbnnvP9w822" },
];

const ROWS_SHOWN = 10;

function signedUsd(n: number): string {
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}${usd(Math.abs(n))}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

export function PortfolioPage() {
  const [owner, setOwner] = useState(readOwner);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [connecting, setConnecting] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [connected, setConnected] = useState<{ wallet: Wallet; account: WalletAccount } | null>(null);
  const wallets = useWallets();
  const resultRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  async function run(next: string) {
    const id = ++requestId.current;
    setState({ kind: "loading", owner: next });
    window.history.replaceState(null, "", `#/portfolio?owner=${encodeURIComponent(next)}`);
    try {
      const result = await getPortfolio(next);
      if (id !== requestId.current) return;
      setState({ kind: "done", result });
      requestAnimationFrame(() => resultRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      if (id !== requestId.current) return;
      const retryable = !(err instanceof CheckError) || err.kind === "network" || err.kind === "server";
      setState({ kind: "error", owner: retryable ? next : "", message: err instanceof CheckError ? err.message : "This wallet didn't load." });
    }
  }

  useEffect(() => {
    const initial = readOwner();
    if (initial) void run(initial);
  }, []);

  async function connect(w: Wallet) {
    setWalletError(null);
    setConnecting(w.name);
    try {
      const account = await connectWallet(w);
      setConnected({ wallet: w, account });
      setOwner(account.address);
      void run(account.address);
    } catch (err) {
      setWalletError(classifyFailure(err) === "rejected" ? "You rejected the connection request." : "Could not connect to that wallet.");
    } finally {
      setConnecting(null);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(owner.trim());
  }

  const busy = state.kind === "loading";

  const hasWallets = wallets.length > 0;

  return (
    <div className="pg pf-page">
      <header className="pg-head" aria-labelledby="pf-title">
        <h1 id="pf-title">What could you sell for?</h1>
        <p>Paste any wallet. We quote each sale. Read only until you sign.</p>
      </header>

      <div className={`ticket pf-ticket${hasWallets ? "" : " is-paste-only"}`}>
        {hasWallets && (
          <div className="pf-connect">
            <span className="pf-label">Connect wallet</span>
            <div className="buy-wallets">
              {wallets.map((w) => (
                <button key={w.name} type="button" className="secondary" disabled={busy || connecting !== null} onClick={() => void connect(w)}>
                  {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
                  {connecting === w.name ? "Connecting" : w.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <form className="pf-paste" onSubmit={onSubmit} aria-label="Check a wallet address">
          <div className="field field-mint">
            <label htmlFor="owner">{hasWallets ? "or paste a wallet address" : "Wallet address"}</label>
            <input
              id="owner"
              name="owner"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Solana wallet address"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </div>
          <button type="submit" className="primary has-icon" disabled={busy}>
            {busy ? "Checking" : "Check wallet"}
          </button>
        </form>
      </div>

      {portfolioAvailable && (
        <p className="pg-try">
          Try{" "}
          {SAMPLE_WALLETS.map((w, i) => (
            <span className="pg-try-item" key={w.address}>
              {i > 0 && ", "}
              <button
                type="button"
                className="pg-try-link"
                disabled={busy}
                onClick={() => {
                  setOwner(w.address);
                  void run(w.address);
                }}
              >
                {w.label}
              </button>
            </span>
          ))}
        </p>
      )}

      <div aria-live="polite">
        {!portfolioAvailable && (
          <p className="notice">Wallet checks are not available in this preview. Use usecheckify.vercel.app to check a wallet.</p>
        )}
        {walletError && <p className="error-line" role="alert">{walletError}</p>}
        {state.kind === "loading" && <p className="status-line">Quoting the tokens in {shortAddress(state.owner)}.</p>}
        {state.kind === "error" && (
          <p className="pg-state is-error" role="alert">
            {state.message}
            {state.owner && (
              <button type="button" className="pg-text-btn" onClick={() => void run(state.owner)}>Retry</button>
            )}
          </p>
        )}
      </div>
      {state.kind === "loading" && <TableSkeleton />}

      {state.kind === "done" && (
        <div className="result" ref={resultRef} tabIndex={-1} aria-label="Portfolio result">
          <PortfolioResult result={state.result} signer={connected && connected.account.address === state.result.owner ? connected : null} hasWallets={hasWallets} />
        </div>
      )}
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className="pg-table-skeleton" aria-hidden="true">
      <div className="skeleton pg-sk-summary" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="skeleton pg-sk-row" />
      ))}
    </div>
  );
}

/** Stablecoins and other base assets need no sale, so they count at face value on both sides. */
const atFaceValue = (r: PortfolioRow) => isBaseAsset(r) || r.exit.status === "stable";

function Headline({ result }: { result: PortfolioResponse }) {
  const t = result.totals;
  if (result.rows.length === 0) {
    return <p className="pf-empty">No priced tokens in this wallet.</p>;
  }
  const base = result.rows.filter(atFaceValue).reduce((sum, r) => sum + r.valueUsd, 0);
  const worth = t.quotedValueUsd + base;
  if (worth <= 0) {
    return <p className="pf-empty">No holding could be quoted right now. Retry in a minute.</p>;
  }
  const sellsFor = t.exitUsd + base;
  const lossPct = Math.max(0, (1 - sellsFor / worth) * 100);
  const excluded: string[] = [];
  if (result.sol?.valueUsd) excluded.push(`${amountText(result.sol.amount)} SOL (${usd(result.sol.valueUsd)})`);
  if (t.notQuotedCount > 0) excluded.push(`${plural(t.notQuotedCount, "unquoted holding", "unquoted holdings")} (${money(t.notQuotedValueUsd)})`);
  if (result.unpriced.count > 0) excluded.push(`${plural(result.unpriced.count, "token", "tokens")} with no CoinGecko price`);
  return (
    <>
      <dl className="pf-figures">
        <div>
          <dt>Worth</dt>
          <dd>{usd(worth)}</dd>
        </div>
        <div>
          <dt>Sells for</dt>
          <dd>
            {backUsd(sellsFor, worth)}
            <span className={`pf-figure-pct is-${lossTone(lossPct)}`}>{signedPct(-lossPct)}</span>
          </dd>
        </div>
      </dl>
      <p className="pf-scope">
        {base > 0 ? `Worth includes the ${QUOTED_MAX} largest quoted tokens and stablecoins at face value.` : `Worth includes the ${QUOTED_MAX} largest quoted tokens.`}
        {excluded.length > 0 ? ` Not counted: ${excluded.join(", ")}.` : ""}
      </p>
    </>
  );
}

const QUOTED_MAX = 15;

type Signer = { wallet: Wallet; account: WalletAccount };

function PortfolioResult({ result, signer, hasWallets }: { result: PortfolioResponse; signer: Signer | null; hasWallets: boolean }) {
  const [sellingMint, setSellingMint] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [sold, setSold] = useState<ReadonlySet<string>>(new Set());
  const [scope, setScope] = useState({ result, signer });
  if (scope.result !== result || scope.signer !== signer) {
    if (scope.result.owner !== result.owner || scope.signer !== signer) setSold(new Set());
    setScope({ result, signer });
    setSellingMint(null);
    setShowAll(false);
  }
  const selling = sellingMint ? (result.rows.find((r) => r.mint === sellingMint) ?? null) : null;
  function closeSell() {
    const mint = sellingMint;
    setSellingMint(null);
    if (mint) requestAnimationFrame(() => document.getElementById(sellButtonId(mint))?.focus());
  }
  const t = result.totals;
  const flagged = result.rows.filter((r) => r.flag !== null).length;
  const shown = showAll ? result.rows : result.rows.slice(0, ROWS_SHOWN);
  return (
    <>
      <section className="exit pf-summary" aria-label="Exit summary">
        <p className="token-name">
          Wallet <span className="mono-ish" title={result.owner}>{shortAddress(result.owner)}</span>, priced{" "}
          <time dateTime={result.asOf}>{utcStamp(result.asOf)}</time>
        </p>
        <Headline result={result} />
        <ul className="pf-notes">
          {flagged > 0 && (
            <li className="pf-flagged">
              {plural(flagged, "holding loses", "holdings lose")} over 15% on exit or cannot be sold.
            </li>
          )}
          {result.dustCount > 0 && <li>{plural(result.dustCount, "token is", "tokens are")} worth less than one cent.</li>}
        </ul>
      </section>

      {result.rows.length > 0 && (
        <table className="pf-table pg-pf-table">
          <caption className="sr-only">Holdings by value</caption>
          <thead>
            <tr>
              <th scope="col">Token</th>
              <th scope="col">Balance</th>
              <th scope="col">Value</th>
              <th scope="col">If sold now</th>
              <th scope="col">Change</th>
              <th scope="col">Last check</th>
              {signer && <th scope="col">Exit</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <Row key={r.mint} row={r} canSell={signer !== null} sold={sold.has(r.mint)} onSell={() => setSellingMint(r.mint)} />
            ))}
          </tbody>
        </table>
      )}
      {shown.length < result.rows.length && (
        <button type="button" className="buy-text pf-show-all" onClick={() => setShowAll(true)}>
          Show all {result.rows.length}
        </button>
      )}
      {signer && selling && (
        <SellPanel
          key={`${result.owner}:${selling.mint}`}
          row={selling}
          wallet={signer.wallet}
          account={signer.account}
          onClose={closeSell}
          onSent={() => setSold((prev) => new Set(prev).add(selling.mint))}
        />
      )}
      {!signer && hasWallets && result.rows.some((r) => r.flag === "loss") && (
        <p className="quote-note">Connect this wallet to sell. We never hold funds.</p>
      )}
      {result.others.count > 0 && (
        <p className="quote-note">
          {plural(result.others.count, "more holding", "more holdings")} worth {money(result.others.valueUsd)} are not listed.
        </p>
      )}

      <p className="pg-source">Prices and PnL: CoinGecko. Quotes: Jupiter, full balance to USDC, 0.5% slippage.</p>
    </>
  );
}

type Badge = { text: string; tone?: "fail" };

function exitCell(r: PortfolioRow): { value: string; loss: string; badge: Badge | null } {
  if (isBaseAsset(r)) return { value: money(r.valueUsd), loss: "-", badge: { text: "no sale needed" } };
  if (isFrozen(r)) return { value: "$0", loss: "-", badge: { text: "frozen", tone: "fail" } };
  switch (r.exit.status) {
    case "quoted":
      return {
        value: r.exit.returnUsd !== null && r.exit.returnUsd >= 0.01 && r.exit.returnUsd < r.valueUsd ? backUsd(r.exit.returnUsd, r.valueUsd) : money(r.exit.returnUsd ?? 0),
        loss: r.exit.lossPct === null ? "-" : signedPct(-r.exit.lossPct),
        badge: null,
      };
    case "stable":
      return { value: money(r.valueUsd), loss: "-", badge: { text: "stablecoin" } };
    case "no_route":
      return { value: "$0", loss: "-", badge: { text: "can't sell", tone: "fail" } };
    case "quote_failed":
      return { value: "-", loss: "-", badge: { text: "quote failed" } };
    default:
      return { value: "-", loss: "-", badge: { text: "not quoted" } };
  }
}

function PnlLines({ row }: { row: PortfolioRow }) {
  const pnl = row.pnl;
  if (!pnl || (pnl.realizedUsd === null && pnl.unrealizedUsd === null)) return null;
  if (isBaseAsset(row)) return null;
  const plausible = (value: number | null) => value !== null && value !== 0 && Math.abs(value) <= Math.max(row.valueUsd * 2, 50);
  if (!plausible(pnl.realizedUsd) && !plausible(pnl.unrealizedUsd)) return null;
  return (
    <span className="pg-pnl" title="CoinGecko wallet PnL for this token">
      {[
        plausible(pnl.realizedUsd) ? `${signedUsd(pnl.realizedUsd!)} realized` : null,
        plausible(pnl.unrealizedUsd) ? `${signedUsd(pnl.unrealizedUsd!)} unrealized` : null,
      ]
        .filter(Boolean)
        .join(", ")}
    </span>
  );
}

function isFrozen(r: PortfolioRow): boolean {
  return r.frozen === true || r.flag === "frozen";
}

function sellButtonId(mint: string): string {
  return `pf-sell-${mint}`;
}

function Row({ row, canSell, sold, onSell }: { row: PortfolioRow; canSell: boolean; sold: boolean; onSell: () => void }) {
  const label = row.symbol ? row.symbol.replace(/^\$/, "") : shortAddress(row.mint);
  const cell = exitCell(row);
  const tone = row.flag ? "is-flagged" : undefined;
  const checkHref = `#/?mint=${encodeURIComponent(row.mint)}`;
  return (
    <tr className={tone}>
      <th scope="row" data-label="Token">
        <span className="pf-symbol">
          <a className="pf-row-link" href={checkHref}>
            {label}
          </a>
          {cell.badge && <span className={`pf-kind${cell.badge.tone ? ` is-${cell.badge.tone}` : ""}`}>{cell.badge.text}</span>}
        </span>
        {row.name && <span className="pf-name">{row.name}</span>}
      </th>
      <td data-label="Balance" className="pf-balance">{amountText(row.amount)}</td>
      <td data-label="Value" className="pf-value">
        {money(row.valueUsd)}
        <PnlLines row={row} />
      </td>
      <td data-label="If sold now" className={row.exit.status === "quoted" || row.exit.status === "stable" ? "pf-out" : "pf-out pf-muted"}>
        {cell.value}
      </td>
      <td data-label="Change" className={cell.loss === "-" || row.exit.lossPct === null ? "pf-change pf-muted" : `pf-change is-${lossTone(row.exit.lossPct)}`}>
        {cell.loss}
      </td>
      <td data-label="Last check" className="pf-check">
        {isBaseAsset(row) ? (
          <span className="pf-muted">-</span>
        ) : row.lastCheck ? (
          <a href={checkHref} className={`pf-verdict verdict-text-${row.lastCheck.verdict}`}>
            {verdictLabel[row.lastCheck.verdict]}
          </a>
        ) : (
          <a href={checkHref}>Check</a>
        )}
      </td>
      {canSell && (
        <td data-label="Exit" className="pf-exit">
          {sold ? (
            <span className="pf-muted" id={sellButtonId(row.mint)} tabIndex={-1}>
              Sale sent
            </span>
          ) : row.exit.status === "quoted" && !isFrozen(row) && /^[1-9]\d*$/.test(row.sellRaw) ? (
            <button
              type="button"
              id={sellButtonId(row.mint)}
              className={row.flag ? "secondary small pf-sell-btn pf-sell-flagged" : "secondary small pf-sell-btn"}
              aria-label={`Sell ${label} to USDC`}
              onClick={onSell}
            >
              Sell to USDC
            </button>
          ) : (
            <span className="pf-muted">
              <span aria-hidden="true">-</span>
              <span className="sr-only">Not sellable here</span>
            </span>
          )}
        </td>
      )}
    </tr>
  );
}
