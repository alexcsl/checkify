export function HowPage() {
  return (
    <article className="prose-page" aria-labelledby="how-title">
      <h1 id="how-title">How it works</h1>
      <p className="lede">
        A chart shows what the last trades paid. It does not show what you would get if you tried to leave. Checkify measures
        that directly, then explains the result with data from CoinGecko and the Solana chain.
      </p>

      <h2>The exit test</h2>
      <p>
        For your trade size, Checkify asks Jupiter for a buy quote in USDC, then a sell quote for exactly the tokens that buy
        would return. The difference is what a round trip costs right now: price impact, pool fees and spread on both legs.
        It repeats this at half and three times your size, so you can see how fast the cost grows.
      </p>
      <p>
        Pass: lose 5% or less at your size. Fail: lose more than 15%. A quote is not a fill, so the swap is always
        re-quoted before you sign.
      </p>

      <h2>The signals behind the verdict</h2>
      <p>
        Checkify reads every pool, recent trades and the holder list from CoinGecko, and the mint account from Solana RPC.
        Each signal has a written threshold and a source. The verdict is the worst status among the deciding signals, and
        missing data can only lower it.
      </p>

      <h2>Why volume concentration is context only</h2>
      <p>
        Wash trading means a few wallets buying and selling to each other to fake volume. The obvious test is to look for
        wallets on both sides of the book. On large, healthy tokens such as BONK, JUP and WIF, arbitrage and market-making
        bots do exactly that: they produced 40 to 70% of volume from wallets that both bought and sold, and up to 92% of
        volume from the top five wallets.
      </p>
      <p>
        Those numbers cannot separate a wash ring from a busy arbitrage desk, so volume concentration is shown for context and
        does not change the verdict. Round-trip wallets is a sharper test and does decide: it counts only wallets that trade
        a single pool, make at least four trades after same-second buy and sell pairs are dropped, and end with almost no
        position. Large healthy tokens score under 4% on it, while fake markets score 100%. The benchmark checks whether its
        bands hold.
      </p>

      <p>
        <a className="secondary" href="#/">Check a token</a>
      </p>
    </article>
  );
}
