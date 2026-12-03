# Idea v2 (after board round 1)

Changes from v1 are driven by the board: supporter, skeptic, technical critic, judges panel, investor.

## Honest positioning
Jupiter already shows price impact, Shield warnings and an opaque Organic Score. v1's claim "nobody shows price impact" was false. The defensible gap:
- Round-trip exit cost at the user's size (buy then sell back), not one-way impact.
- Volume reality: how much of reported volume is plausibly real and from how many wallets.
- Reproducible, explainable verdict with a published benchmark (false-green rate). Jupiter's score is opaque and self-described as manipulable.
- Cross-pool divergence across all pools of the token.

Pitch: "Rug checkers tell you if a token's contract is safe. [Name] tells you if its market is real at the size you are about to trade: what you would get back if you sold right after buying, and how much of its volume is real. Built on CoinGecko onchain data, reproducible, and benchmarked."

## Verdict policy (liability-driven)
- Labels: "Market holds" / "Caution" / "Market fails" / "Insufficient data". Never "safe" or "scam".
- "Market holds" must be earned: every independent check passes, minimum liquidity and token age met, sample sufficiency met (trade count and time span). Any missing input caps at "Caution".
- "No evidence of wash trading" is never shown as "verified organic".
- Every output: timestamp, data source per signal, "Powered by CoinGecko", not-financial-advice line.

## Headline features (MVP)
1. Exit test: Jupiter quotes buy $X then sell back the received amount. "Put in $500, get back $412 immediately (-17.6%)."
2. Volume reality: from pool trades (all pools, Analyst trading_period and pagination) plus top traders: "Of $1.2M 24h volume, N wallets produced 70%; X round-trip wallets; uniform-size cluster." Labelled as estimate with sample window.
3. Supporting checks: cross-pool divergence, holder concentration (top 40), mint/freeze authority, age, pool count, GT Score as one input.
4. Benchmark page: labelled set (SolRPDS, MemeTrans, manual recent rugs, top-volume healthy controls), confusion matrix, false-green count. Fixtures recorded live now.
5. Buy in flow: Jupiter swap signed in the user's wallet. Flat 30 bps platform fee on every verdict (never verdict-dependent, to avoid conflict of interest). Prefer the Jupiter path with no Jupiter cut on the fee if verified; else accept 20% cut. Time-boxed to one day; fallback is a deep link to Jupiter.
6. MCP tool for agents (free, rate-limited, returns verdict and reasons, not raw CoinGecko data). Demo: an agent refuses a wash-traded buy.
7. Telegram bot: paste a mint, get the verdict card, "Buy" opens the web app prefilled. Non-custodial. First thing cut if time runs short.

## CoinGecko depth (architectural, not decorative)
- Onchain token info, pools, pool trades, top traders, top holders, OHLCV per check.
- Megafilter daily scan of new and trending Solana pools, auto-generating verdict cards for distribution ("Today's market-fail list").
- Stretch: WebSocket pool stats to re-score a verdict page live.

## Tracks
Trading (primary), AI Agents (MCP), Consumer (Telegram plus share cards). Skip Analytics.

## Business
- Revenue: flat 30 bps swap fee. Break-even about $62k monthly swap volume against about $150/month costs.
- Distribution: share cards on X, daily market-fail list, small caller groups, public /check URL and MCP for other bots.
- Compliance: app-only, no raw data resale, no paid score API until CoinGecko confirms in writing (email before launch). Non-custodial.
- North-star metric: weekly swaps executed after a check.
- Post-hackathon: held-token exit monitor (connect wallet, exit cost per holding over time, alert on degradation) as the retention feature.

## Risks and day-1 spikes
- Freshness: measure CoinGecko indexing lag on brand-new pump.fun/PumpSwap/Meteora tokens. If lag is large, position on tokens older than ~1 hour and say so.
- Jupiter: confirm API key, fee path, Token-2022 and bonding-curve routability.
- Top traders endpoint shape and window.
- False green on camera: demo only uses tokens from the benchmark set plus one live token checked beforehand.

## Architecture
- TypeScript deterministic scoring library (no I/O), fixture-tested.
- Cloudflare Workers (Hono): /check, Telegram webhook (grammY), remote MCP, cron for daily megafilter scan; D1 for check logs and cards. Free plan first, $5 paid plan if the 10 ms CPU limit bites.
- Vite + React static web app, wallet adapter, Jupiter swap, OG share images rendered by the Worker.

## Cut order if late
Telegram bot, then WebSocket live re-score, then daily scan automation (do it manually), then MCP. Never cut: scoring library, benchmark, web check, exit test, README, demo video.
