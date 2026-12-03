# Idea v1: Pre-Sign Token Risk Check (working name)

## Context
- Hackathon: "Long Tail: a Coingecko API Hackathon on Solana" (Superteam Earn x CoinGecko API). Build window 1 to 15 Dec 2026, deadline 15 Dec 2026 23:59 UTC. Results 22 Dec.
- 4 tracks: AI Agents, Trading, Analytics, Consumer. 5 winners per track. $25K USDC total plus one-year CoinGecko API plans. A project may enter more than one track.
- Required: works end to end and judge can run it from README; CoinGecko API data is core; uses Solana (onchain data, wallet, transaction, payment or program); README sections "How Coingecko API is used" and "How Solana is used"; demo video under 3 minutes; data attribution wherever shown; X post tagging @coingecko_api and @superteam.
- Judging criteria: not published/unknown.
- Builder: one person, 12 days left, also building a separate perps project for another hackathon due Dec 8. Uses many parallel AI coding agents.
- Builder's API: CoinGecko Analyst plan (500k calls/month, 500 req/min, WebSocket, onchain endpoints: token info with GT Score, mint/freeze authority, holder distribution; top holders (max 40 on Solana, beta); top traders; pool trades (last 300 in 24h); megafilter; wallet PnL; OHLCV). Free until 31 Dec 2026, then $129/month unless the builder wins a plan.
- CoinGecko API terms: may charge for products that incorporate the data; may NOT resell, redistribute or syndicate API access or raw data (clause 4.1.6); clause 6.2 restricts "deriving from" data except as permitted, so a paid score API for third parties is a grey area. Attribution "Powered by Coingecko" required.

## Problem
Wallet simulators (Blowfish, Blockaid in Phantom/Solflare) catch malicious transactions, and rug checkers (RugCheck, Rugsight, xAxios, Solsniffer, MemeGuard) check contract signals (mint/freeze authority, LP lock, holder concentration). Nobody tells a buyer whether the MARKET is real at their trade size: fake/wash volume, thin liquidity and brutal price impact, cross-pool price divergence, volume produced by a handful of wallets. People still get wrecked buying long-tail Solana tokens because of this.

## Product
Paste a mint (web or Telegram) plus intended trade size. Get a deterministic verdict: green / yellow / red, always with reasons, confidence level, and the data source per signal. Missing data means "insufficient data", never a guess. If not red, user can buy in the same flow via Jupiter, signing in their own wallet (non-custodial). Red verdict adds friction (explicit confirmation).

Signals:
- Real price impact at the user's size (Jupiter quote) vs pool depth (CoinGecko).
- Wash/fake volume: volume concentration in top traders, uniform trade sizes, same-wallet round trips in recent trades, volume/liquidity turnover.
- Cross-pool price divergence and divergence vs Jupiter quote.
- Holder concentration (top 40), mint/freeze authority, token age, pool count/venues, GT Score as one input.

Positioning: "market-quality check", the safe way to buy long-tail tokens. Contract checks are supporting signals.

## Users (priority order)
a) retail traders pasting a mint, b) Telegram trading-bot style users wanting a check before buying, c) AI agents/bots via MCP tool (free, rate-limited until CoinGecko licensing is confirmed).

## Business model
Free checks. Revenue = platform fee on swaps executed through the check flow via Jupiter referral/platform fee (around 0.5%, undercutting 1% Telegram bots). Later: paid watchlist alerts when a held token's market quality degrades. B2B score API only with CoinGecko written permission or enterprise license.

## Architecture
- Pure TypeScript deterministic scoring library (no I/O), fixture-tested.
- One backend service (Hono) serving /check, Telegram webhook (grammY), and remote MCP server; small DB for watchlists; cron for alerts. Host undecided (Cloudflare Workers vs Fly.io vs Railway).
- Vite + React static web app with Solana wallet adapter and Jupiter swap. Share cards (OG images) for X.
- Adversarial suite: recorded API fixtures from 20 to 30 labelled tokens (known rugs, wash-traded, healthy). A wrong "safe" verdict is the main product risk.

## MVP by Dec 14
Scoring engine + tests, web app with check and swap, Telegram bot, recorded fixtures, README, demo video. Stretch: MCP agent tool, watchlist alerts, browser extension pre-sign hook, LLM explanation layer (LLM only explains, never scores).
