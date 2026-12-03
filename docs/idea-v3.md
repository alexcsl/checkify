# Idea v3 (after board round 2) - working name: Exit Check

Board scores v1 to v2 (judges, avg of 3): API use 7 to 8, problem 7.7 to 8, novelty 6.3 to 7.3, demo 6.3 to 7.7, Solana 6.7 to 7.3, viability 6 to 6.3. v3 targets the remaining blockers: benchmark credibility, live data in the demo, real-user evidence, scope.

## Pitch
Before you buy a long-tail Solana token, see what you would actually get back if you sold right away, and whether its volume is real, from a benchmarked verdict built on CoinGecko onchain data.

## Hero: the exit test
- Jupiter buy quote for $X, then sell quote of the buy `outAmount`, same fee settings both legs. Headline: "Put in $500, get back $412 now (-17.6%)".
- Run at 0.5x, 1x, 3x of the user's size. Platform fee excluded from exit loss, shown separately.
- Timestamped. Re-quoted right before any swap. Labelled "quote, not a guarantee".
- Token-2022 with transfer-fee or transfer-hook extension: capped at Caution (or Insufficient data).
- Paired immediately with CoinGecko pool depth and pool list that explain the loss.

## Explanations (only surface prominently when exit cost is bad or suspicious)
- Volume reality: wallet bar/bubble chart from pool trades (all pools, Analyst trading_period and pagination) and top traders, round-trip wallets highlighted. Sample window and trade count shown small but always.
- Cross-pool divergence, holder concentration (top 40), mint/freeze authority, age, pool count, GT Score.

## Verdict policy
Labels: Market holds / Caution / Market fails / Insufficient data. Never "safe" or "scam". Verdict = minimum across signals.
Starting thresholds for "Market holds" (tuned on the training half of the benchmark only):
- Liquidity >= max($50k, 20x trade size); age >= 24h (or >= 1h with explicit label if indexing lag is small).
- Sample >= 200 trades, >= 2h span, >= 100 distinct wallets.
- Exit loss <= 5% at 1x and <= 10% at 3x; > 15% at 1x is Market fails.
- Top 5 wallets <= 40% of sampled volume; round-trip wallets < 10% of volume.
- Cross-pool divergence < 3%. Mint and freeze authority revoked, else best is Caution.
Every output: timestamp, source per signal, "Powered by CoinGecko" plus link, not-financial-advice line.

## Benchmark (the credibility asset)
- Labels from outcomes, not dataset rug tags: realized 24h max drawdown and realized round-trip loss after the check, collected automatically from CoinGecko OHLCV and later quotes.
- Sources: SolRPDS, MemeTrans and recent known rugs as candidates; healthy controls from top-volume tokens. Record fixtures live now.
- Freeze thresholds on a training half; report only held-out results with counts and 95% intervals.
- Forward test: log every live check from day 1 and score it 24h later. Report the share of Caution and Insufficient data verdicts too.

## Surfaces
1. Web app (Vite + React): check, exit test, explanations, benchmark page, Jupiter buy signed in user's wallet.
2. MCP tool (stateless Streamable HTTP via createMcpHandler): returns verdict and reasons, no raw CoinGecko data. Demo: agent refuses the wash-traded buy.
3. Telegram bot (grammY): verdict card plus "Buy" link to web. First cut.

## CoinGecko depth
Per check: token info, pools, pool trades, top traders, top holders, OHLCV. Daily megafilter scan of new and trending Solana pools generates the "market-fail list" (split across cron invocations). One live re-score moment in the demo (WebSocket if cheap, else re-run on camera).

## Tracks
Trading (primary), AI Agents (MCP). Consumer only if Telegram ships.

## Business
- Flat 30 bps platform fee on every verdict via Jupiter, using the fee path with no Jupiter cut if verified. Time-box 1 day; fallback deep link to Jupiter with no fee. Pitch spends time on utility; revenue is a design note.
- Open question the funnel test answers: swap-fee product vs research tool monetized by exit-monitor alerts.
- Funnel test before 15 Dec with 20 to 30 real traders (caller groups, X): share of checks ending Holds/Caution, share that swap, next-day return. Numbers go in README and demo.
- Compliance: app only, no raw data or paid score API; email CoinGecko on day 1 for written confirmation; non-custodial.
- North-star: weekly swaps executed after a check. Post-hackathon retention feature: held-token exit monitor.

## Architecture
- packages/core: deterministic TS scoring, no I/O, fixture-tested.
- Cloudflare Workers (Hono) + D1 + Cron: /check, MCP, Telegram webhook, daily scan, check log for the forward test. OG cards pre-rendered on cron or Workers Paid ($5/mo) for CPU.
- Static web app on Cloudflare Pages.

## Day-1 spikes
CoinGecko indexing lag on new pump.fun/PumpSwap/Meteora tokens; top_traders response shape and window; Jupiter key, fee path, Token-2022 and bonding-curve routability; grammY on Workers; name availability.

## Cut order
Telegram, live re-score via WebSocket, daily scan automation (do manually), fee path (deep link), MCP. Never cut: core scoring, exit test, benchmark, web check, README, demo video.

## Demo (under 3 min)
1. 0:00 Wash-traded token looks fine on a rug checker and Jupiter. Exit test: $500 in, $412 back.
2. 0:25 Why: CoinGecko pool depth, wallet chart with round-trip wallets, divergence. Sources on screen.
3. 1:00 Healthy token: Market holds, live re-score, buy in own wallet.
4. 1:30 Agent via MCP checks three candidates, refuses one.
5. 2:00 Benchmark: held-out results with intervals, forward-test log, funnel numbers.
6. 2:40 Architecture, README run command, CoinGecko and Solana usage.
