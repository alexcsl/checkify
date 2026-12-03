# X post

## Main post (under 280 characters)

Checkify tells you what it costs to get out of a Solana token before you buy, and whether its market is real. Paste a mint, see a buy then sell-back loss in dollars, plus the signals behind the verdict. Built on @coingecko_api for @superteam Long Tail. https://checkify-web.checkify-worker.workers.dev

Attach: the demo video, or a screenshot of the exit-test ruler on a failing token.

## Thread

1/ Long-tail Solana tokens often look tradable when they are not. A few wallets wash the volume, liquidity is thin, and holders are concentrated. Checkify gives one answer: what a buy followed by a sell costs at your size. https://checkify-web.checkify-worker.workers.dev

2/ The exit test asks Jupiter for a buy quote, then a sell-back quote, at 0.5x, 1x and 3x your size. "$500 in, $412 back" is easier to act on than a score. Quotes are timestamped and are not a guarantee.

3/ Nine signals decide the verdict and a tenth is shown as context. Pool trades, pools, holders and top traders come from the @coingecko_api onchain endpoints. Mint and freeze authority and Token-2022 extensions come from the Solana mint account. Each signal shows its threshold, reason and source.

4/ Verdicts are Market holds, Caution, Market fails or Insufficient data. Checkify never says "safe". The worst signal wins, and missing data cannot produce "holds".

5/ Checkify scores itself. Every check is logged, re-priced 24 hours later and labelled. Thresholds were set on a train split. The held-out split reports false holds with a 95% upper bound. First labels arrive 4 Dec, and the benchmark page shows what exists so far.

6/ Agents can call the same check over MCP: tool check_token, stateless endpoint, verdict and reasons only. Checks are free. Swaps through the app carry a flat 30 bps fee, the same for every verdict. Code and README are in the GitHub repo (add link). Thanks @superteam and @coingecko_api. Powered by CoinGecko.
