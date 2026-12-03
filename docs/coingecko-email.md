To: support@coingecko.com
Subject: [Hackathon] Long Tail: API terms question for a token risk-check app

Hi CoinGecko API team,

I am building Checkify for the Long Tail hackathon on Superteam Earn, using the Analyst plan key issued for the event.

Checkify checks a long-tail Solana token before a user buys it. It combines CoinGecko onchain data (token info, pools, pool trades, top traders, top holders, OHLCV, megafilter) into a verdict such as "Market holds", "Caution" or "Market fails", with the reasons behind it. Every screen shows "Powered by CoinGecko" with a link to your API page.

Before launch I want to confirm I am within your API terms on three points:

1. The app shows users derived verdicts and a few supporting figures (for example liquidity depth, share of volume from the top wallets, holder concentration), never full raw datasets. Is this fine under clauses 4.1.6 and 6.2?
2. The app may charge a small platform fee on swaps users choose to make through it (via Jupiter). There is no charge for the data or the checks. Is this fine on a paid plan?
3. An MCP tool lets AI agents request a verdict for a token. It returns the verdict and reasons, not raw CoinGecko data, and is free and rate-limited. Does this count as redistribution? If it does, what plan or license would cover it?

Thank you,
[your name]
Checkify
