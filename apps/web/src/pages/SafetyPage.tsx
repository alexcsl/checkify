const FEE_WALLET = "3HbFQLDhsQDBXVw6ZuwMvTM9cDkmcj5zLkKFBjSNHrbs";
const FEE_ACCOUNT = "2Wy1h8pBD2Fen9J8UHmdW8xmTFrCYK6X3GAE88QEUnLf";

const facts: { title: string; body: string }[] = [
  { title: "No sign-up", body: "No account, email or wallet connection is needed to check a token." },
  { title: "No custody", body: "Checkify never holds funds or private keys. Every buy or sell is signed in your own wallet." },
  { title: "No token", body: "There is no Checkify token, presale or airdrop. Anyone offering one is not us." },
  { title: "One fee", body: "0.3% on swaps you choose to make through Checkify. Checks, the board and portfolio reads are free." },
  { title: "Open source", body: "Every rule, threshold and line of code is public on GitHub." },
  { title: "Public track record", body: "The benchmark page scores past verdicts against what each market did 24 hours later." },
];

export function SafetyPage() {
  return (
    <article className="prose-page" aria-labelledby="safety-title">
      <h1 id="safety-title">Safety and fees</h1>
      <p className="lede">
        Checkify is a read-only market check with optional buy and sell buttons. This page lists what it can and cannot do, where
        its numbers come from and how it makes money, so you can verify each claim yourself.
      </p>

      <dl className="fact-grid">
        {facts.map((f) => (
          <div key={f.title}>
            <dt>{f.title}</dt>
            <dd>{f.body}</dd>
          </div>
        ))}
      </dl>

      <h2>What happens when you buy or sell</h2>
      <p>
        Checkify asks Jupiter for a swap, from SOL to the token on a buy or from the token to USDC on a sell, and builds an unsigned transaction. Your wallet opens it and
        shows the amounts before anything is sent. The transaction only swaps through Jupiter and pays the fee below; it
        cannot grant Checkify any later access to your wallet. If you close the wallet prompt, nothing happens.
      </p>
      <p>
        Never paste a seed phrase or private key into any site, including this one. Checkify will never ask for either.
      </p>

      <h2>Where the fee goes</h2>
      <p>
        The 0.3% fee (30 basis points) is taken by Jupiter&apos;s platform fee, in SOL on buys and in USDC on sells, and paid to one public wallet. You
        can see every payment on Solscan:
      </p>
      <ul className="plain-list">
        <li>
          Fee wallet{" "}
          <a href={`https://solscan.io/account/${FEE_WALLET}`} target="_blank" rel="noreferrer">
            <code>{FEE_WALLET}</code>
          </a>
        </li>
        <li>
          Fee account (wrapped SOL){" "}
          <a href={`https://solscan.io/account/${FEE_ACCOUNT}`} target="_blank" rel="noreferrer">
            <code>{FEE_ACCOUNT}</code>
          </a>
        </li>
        <li>Fee account (USDC): the fee wallet&apos;s USDC account</li>
      </ul>
      <p>The fee is listed in the buy and sell panels next to the price impact before you sign.</p>

      <h2>Where the numbers come from</h2>
      <ul className="plain-list">
        <li>
          <strong>CoinGecko API</strong>: pools, recent trades, holders, token prices and honeypot flags.
        </li>
        <li>
          <strong>Jupiter</strong>: the buy and sell quotes behind the exit cost, and the swap itself.
        </li>
        <li>
          <strong>Solana RPC</strong>: mint and freeze authority, supply and token program.
        </li>
      </ul>
      <p>
        Every check shows the time it was quoted. A quote is not a fill, and a market that passes today can fail tomorrow.
        Checkify describes market conditions at one moment; it is not financial advice.
      </p>

      <h2>Other ways to use it</h2>
      <ul className="plain-list">
        <li>
          Telegram:{" "}
          <a href="https://t.me/Checkify_SOL_Bot" target="_blank" rel="noreferrer">
            @Checkify_SOL_Bot
          </a>{" "}
          checks a mint in chat and alerts you when the exit cost of a token you watch gets worse.
        </li>
        <li>
          Browser extension: a Check exit button on pump.fun and DexScreener token pages. It reads only the page URL.{" "}
          <a href="https://github.com/alexcsl/checkify/tree/main/apps/extension" target="_blank" rel="noreferrer">
            Install from GitHub
          </a>
        </li>
        <li>
          AI agents: an MCP endpoint with a <code>check_token</code> tool, and a pay-per-check endpoint at 0.01 USDC over
          x402.
        </li>
      </ul>

      <p>
        Source code:{" "}
        <a href="https://github.com/alexcsl/checkify" target="_blank" rel="noreferrer">
          github.com/alexcsl/checkify
        </a>
      </p>

      <p>
        <a className="secondary" href="#/">Check a token</a>
      </p>
    </article>
  );
}
