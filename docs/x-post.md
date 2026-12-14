# X post

Post from your own account. Attach docs/screenshots/02-result-fails.png to post 1 and the demo video to post 2. Tag @coingecko and @CoinGeckoAPI.

## Post 1

Most Solana tokens look fine on a chart until you try to sell.

I built Checkify for the CoinGecko Long Tail hackathon. Paste a token and it tells you what you'd get back if you sold right after buying, at your size.

$500 into AUCTION sold back for $369. The chart didn't show that.

## Post 2

How it works:

It asks Jupiter for a real buy quote, then a real sell quote for the tokens you'd receive. The gap is your exit cost.

CoinGecko data explains the gap: pool depth, who's trading, whether the volume is real, how concentrated the holders are.

## Post 3

I wanted to know if the verdicts were any good, so every one gets graded a day later.

Over 638 sampled tokens, 81% went bad within a day. That's the base rate, and it's ugly. Tokens marked "Market fails" went bad 71% of the time against 69% for everything else, once you remove the rule that grades itself.

So the edge is small. The exit quote is what matters. The track record page shows all of this, including where the checks add little.

## Post 4

Checks are free. If you swap through Checkify there's a flat 0.3% fee, the same whatever the verdict.

Here's a real mainnet sell built by Checkify, with the fee landing in its account:
https://solscan.io/tx/29xgdpZtwcWA3rUhRJT5MRuqTg6L4BxR8qMbeCefcZ5oMrQes7n6NEWCSDEj18oHD8DYN5W2HPjr7VruGho8uvMw

## Post 5

Try it:
https://usecheckify.vercel.app

There's also a Chrome extension for pump.fun and DexScreener, a Telegram bot (t.me/Checkify_SOL_Bot), and an MCP tool for agents.

Code: https://github.com/alexcsl/checkify
