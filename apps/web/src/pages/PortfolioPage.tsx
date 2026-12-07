import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { CheckError, getPortfolio, isBaseAsset, portfolioAvailable, type PortfolioResponse, type PortfolioRow } from "../api.ts";
import { SellPanel } from "../components/SellPanel.tsx";
import { backUsd, signedPct, shortAddress, usd, utcStamp, verdictLabel } from "../format.ts";
import { classifyFailure, connectWallet, useWallets } from "../wallet.ts";

type State =
  | { kind: "idle" }
  | { kind: "loading"; owner: string }
  | { kind: "error"; message: string }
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
  { label: "Active trader", address: "Aouh2PN56VzVe1p6HrBHUAyHEVedTgek4nRCSJPJVDn4" },
  { label: "xStock holder", address: "5ygdNYyzTujVT4XZ3Lqwb8PQSN77nh89msTxyW5LxVjy" },
];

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
      setState({ kind: "error", message: err instanceof CheckError ? err.message : "Something went wrong while reading this wallet." });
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

  return (
    <>
      <section className="intro" aria-labelledby="pf-title">
        <h1 id="pf-title">What your tokens return if you sell them now</h1>
        <p>
          Connect a wallet or paste any Solana wallet address. Each holding is valued at its CoinGecko price, then Jupiter
          quotes selling the full balance to USDC. Checking is read only. If you connect the wallet, you can sell a holding to
          USDC yourself; nothing is signed unless you approve it.
        </p>
      </section>

      <div className="ticket pf-ticket">
        <div className="pf-connect">
          <span className="pf-label">Connect wallet</span>
          {wallets.length === 0 ? (
            <p className="pf-hint">No Solana wallet extension found in this browser. Paste an address instead.</p>
          ) : (
            <div className="buy-wallets">
              {wallets.map((w) => (
                <button key={w.name} type="button" className="secondary" disabled={busy || connecting !== null} onClick={() => void connect(w)}>
                  {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
                  {connecting === w.name ? "Connecting" : w.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <form className="pf-paste" onSubmit={onSubmit} aria-label="Check a wallet address">
          <div className="field field-mint">
            <label htmlFor="owner">or paste a wallet address</label>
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
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Checking" : "Check wallet"}
          </button>
        </form>
      </div>

      {portfolioAvailable && (
        <div className="examples">
          <span id="pf-examples-label">Try a live wallet</span>
          <ul aria-labelledby="pf-examples-label">
            {SAMPLE_WALLETS.map((w) => (
              <li key={w.address}>
                <button
                  type="button"
                  className="chip"
                  disabled={busy}
                  onClick={() => {
                    setOwner(w.address);
                    void run(w.address);
                  }}
                >
                  {w.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div aria-live="polite">
        {!portfolioAvailable && (
          <p className="notice">Wallet checks are not available in this preview. Use usecheckify.vercel.app to check a wallet.</p>
        )}
        {walletError && <p className="error-line" role="alert">{walletError}</p>}
        {state.kind === "loading" && (
          <p className="status-line">Reading holdings for {shortAddress(state.owner)}, pricing them and quoting each sale.</p>
        )}
        {state.kind === "error" && <p className="error-line" role="alert">{state.message}</p>}
      </div>

      {state.kind === "done" && (
        <div className="result" ref={resultRef} tabIndex={-1} aria-label="Portfolio result">
          <PortfolioResult result={state.result} signer={connected && connected.account.address === state.result.owner ? connected : null} />
        </div>
      )}
    </>
  );
}

function Headline({ result }: { result: PortfolioResponse }) {
  const t = result.totals;
  if (result.rows.length === 0) {
    return <p className="exit-headline exit-empty">This wallet holds no tokens with a CoinGecko price above one cent.</p>;
  }
  if (t.quotedValueUsd <= 0) {
    return <p className="exit-headline exit-empty">No holding could be quoted right now. Try again in a minute.</p>;
  }
  const lossPct = t.lossPct ?? Math.round((1 - t.exitUsd / t.quotedValueUsd) * 1000) / 10;
  const zone = lossPct > 15 ? "fail" : lossPct > 5 ? "caution" : "pass";
  const change = signedPct(-lossPct);
  return (
    <p className={`exit-headline zone-${zone}`}>
      Your tokens are worth <strong>{usd(t.quotedValueUsd)}</strong> at market price. Selling everything now returns{" "}
      <strong>{backUsd(t.exitUsd, t.quotedValueUsd)}</strong> <span className="exit-change">({change})</span>.
    </p>
  );
}

type Signer = { wallet: Wallet; account: WalletAccount };

function PortfolioResult({ result, signer }: { result: PortfolioResponse; signer: Signer | null }) {
  const [sellingMint, setSellingMint] = useState<string | null>(null);
  const [sold, setSold] = useState<ReadonlySet<string>>(new Set());
  const [scope, setScope] = useState({ result, signer });
  if (scope.result !== result || scope.signer !== signer) {
    if (scope.result.owner !== result.owner || scope.signer !== signer) setSold(new Set());
    setScope({ result, signer });
    setSellingMint(null);
  }
  const selling = sellingMint ? (result.rows.find((r) => r.mint === sellingMint) ?? null) : null;
  function closeSell() {
    const mint = sellingMint;
    setSellingMint(null);
    if (mint) requestAnimationFrame(() => document.getElementById(sellButtonId(mint))?.focus());
  }
  const t = result.totals;
  const flagged = result.rows.filter((r) => r.flag !== null).length;
  return (
    <>
      <section className="exit pf-summary" aria-label="Exit summary">
        <p className="token-name">
          Wallet <span className="mono-ish" title={result.owner}>{shortAddress(result.owner)}</span>, priced{" "}
          <time dateTime={result.asOf}>{utcStamp(result.asOf)}</time>
        </p>
        <Headline result={result} />
        <ul className="pf-notes">
          {result.pnl && (result.pnl.realizedUsd !== null || result.pnl.unrealizedUsd !== null) && (
            <li>
              CoinGecko wallet PnL:
              {result.pnl.realizedUsd !== null ? ` ${signedUsd(result.pnl.realizedUsd)} realized` : ""}
              {result.pnl.realizedUsd !== null && result.pnl.unrealizedUsd !== null ? "," : ""}
              {result.pnl.unrealizedUsd !== null ? ` ${signedUsd(result.pnl.unrealizedUsd)} unrealized` : ""}
              {result.pnl.unrealizedUsd !== null && t.quotedValueUsd > 0
                ? ` (${signedUsd(result.pnl.unrealizedUsd - (t.quotedValueUsd - t.exitUsd))} after current exit loss)`
                : ""}
              {result.pnl.totalTokens !== null && result.pnl.totalTokens > 0
                ? ` across ${plural(result.pnl.totalTokens, "token", "tokens")}`
                : ""}
              .
            </li>
          )}
          {flagged > 0 && (
            <li className="zone-text-fail">
              {plural(flagged, "holding loses", "holdings lose")} more than 15% on exit or cannot be sold.
            </li>
          )}
          {t.notQuotedCount > 0 && (
            <li>
              {plural(t.notQuotedCount, "smaller holding", "smaller holdings")} worth {money(t.notQuotedValueUsd)} not quoted. The
              check quotes the 15 largest.
            </li>
          )}
          {result.sol && (
            <li>
              {amountText(result.sol.amount)} SOL{result.sol.valueUsd !== null ? ` (${usd(result.sol.valueUsd)})` : ""} not included:
              SOL needs no sale.
            </li>
          )}
          {result.unpriced.count > 0 && (
            <li>
              {result.unpriced.count === 1
                ? "1 token has no CoinGecko price and is not counted."
                : `${result.unpriced.count.toLocaleString("en-US")} tokens have no CoinGecko price and are not counted.`}
            </li>
          )}
          {result.dustCount > 0 && <li>{plural(result.dustCount, "token is", "tokens are")} worth less than one cent.</li>}
        </ul>
      </section>

      {result.rows.length > 0 && (
        <table className="pf-table">
          <caption className="sr-only">Holdings by value</caption>
          <thead>
            <tr>
              <th scope="col">Token</th>
              <th scope="col">Balance</th>
              <th scope="col">Value at price</th>
              <th scope="col">If sold now</th>
              <th scope="col">Change</th>
              <th scope="col">Last check</th>
              {signer && <th scope="col">Exit</th>}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <Row key={r.mint} row={r} canSell={signer !== null} sold={sold.has(r.mint)} onSell={() => setSellingMint(r.mint)} />
            ))}
          </tbody>
        </table>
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
      {!signer && result.rows.some((r) => r.flag === "loss") && (
        <p className="quote-note">Connect this wallet to sell a holding to USDC in one signed transaction. Checkify never holds your funds.</p>
      )}
      {result.others.count > 0 && (
        <p className="quote-note">
          {plural(result.others.count, "more holding", "more holdings")} worth {money(result.others.valueUsd)} are not listed.
        </p>
      )}

      <p className="pf-attribution">
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko</a>
        <span>Prices and wallet PnL from CoinGecko onchain API.</span>
        <a href="https://jup.ag" target="_blank" rel="noreferrer">Exit quotes from Jupiter</a>
        <span>Full balance to USDC, 0.5% slippage, quoted at the time above.</span>
      </p>
    </>
  );
}

function exitCell(r: PortfolioRow): { value: string; loss: string } {
  if (isBaseAsset(r)) return { value: money(r.exit.returnUsd ?? r.valueUsd), loss: "Base asset, no exit risk" };
  if (isFrozen(r)) return { value: "$0", loss: "Frozen, cannot sell" };
  switch (r.exit.status) {
    case "quoted":
      return {
        value: r.exit.returnUsd !== null && r.exit.returnUsd >= 0.01 && r.exit.returnUsd < r.valueUsd ? backUsd(r.exit.returnUsd, r.valueUsd) : money(r.exit.returnUsd ?? 0),
        loss: r.exit.lossPct === null ? "-" : signedPct(-r.exit.lossPct),
      };
    case "stable":
      return { value: money(r.exit.returnUsd ?? 0), loss: r.symbol ? `${r.symbol.replace(/^\$/, "")}, stablecoin` : "Stablecoin" };
    case "no_route":
      return { value: "$0", loss: "Cannot sell" };
    case "quote_failed":
      return { value: "Quote failed", loss: "-" };
    default:
      return { value: "Not quoted", loss: "-" };
  }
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
        <span className="pf-symbol">{label}</span>
        {row.name && <span className="pf-name">{row.name}</span>}
      </th>
      <td data-label="Balance">{amountText(row.amount)}</td>
      <td data-label="Value at price">{money(row.valueUsd)}</td>
      <td data-label="If sold now" className={row.exit.status === "quoted" || row.exit.status === "stable" ? undefined : "pf-muted"}>
        {cell.value}
      </td>
      <td data-label="Change" className={row.flag ? "zone-text-fail pf-strong" : undefined}>{cell.loss}</td>
      <td data-label="Last check">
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
        <td data-label="Exit">
          {sold ? (
            <span className="pf-muted" id={sellButtonId(row.mint)} tabIndex={-1}>
              Sale sent
            </span>
          ) : row.exit.status === "quoted" && !isFrozen(row) && /^[1-9]\d*$/.test(row.sellRaw) ? (
            <button
              type="button"
              id={sellButtonId(row.mint)}
              className={row.flag ? "chip pf-sell-flagged" : "chip"}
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
