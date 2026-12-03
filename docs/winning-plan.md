# Checkify: plan to win (3 Dec 2026)

Sources: two research passes on 3 Dec (Long Tail pages, CoinGecko MCP Hackathon 2025 winners, Colosseum Breakout/Cypherpunk/Frontier winners, Helius Redacted winners, Solana token-safety competitors). Links are in the research notes below.

## What judges will look at

- Long Tail publishes no rubric. Hard rules: CoinGecko data is core, Solana used (data, wallet, tx, payment or program), key server-side, attribution on every data surface, README with "How Coingecko API is used" and "How Solana is used", `env.example`, judge can run it end to end, video under 3 minutes, X post tagging @coingecko_api and @superteam.
- "A recipe with a new skin won't be considered for prizes."
- Organizer-highlighted endpoints: `tokens/{address}/info`, `trending_pools`, `pools/megafilter`, `wallets/{address}/pnl`, `/rwas/list`, webhooks on request, x402.
- CoinGecko's last hackathon (MCP 2025) scored Innovation, Usefulness and Community Love (social engagement and votes).
- Colosseum: the video decides the shortlist; judges want real users and a business that continues.
- Winners turn analysis into an action (GeckoPilot, Plutus, Agent Arc), use the sponsor's own primitives (chainprobe on RugCheck, Latinum on MCP payments), and show traction.

## Where Checkify already wins

No consumer tool quotes the exit cost in dollars at several sizes. The closest is an agent-only MCP tool (`soldefi-mcp can_i_sell`) with no verdict. Jupiter Shield has a yes/no "Not Sellable" and an opaque organic score. Checkify adds a forward-tested public benchmark, which no scanner has.

## Gaps against what traders check first

Dev holding %, top holders split, launchpad status, honeypot flag, bundle or sniper share on new tokens. GMGN and Axiom show these at a glance; without them Checkify looks incomplete.

## Build order

1. Portfolio exit check: connect a wallet, see what every holding returns if sold now, in dollars, with a verdict per token. No competitor has it. Consumer and Trading tracks.
2. Insider panel: dev holding %, holder distribution, launchpad and graduation, honeypot flag and GT Score from `tokens/{address}/info`; a launch-bundle badge for new tokens from same-block, similar-size buys in pool trades.
3. Live market board: the 30-minute cohort already checks trending and new tokens; show the latest verdicts as "what is moving now and can you get out", with a filter for tokenized stocks.
4. Exit-cost alerts through a Telegram bot: `/check <mint>`, `/watch <mint>`, cron re-quotes watched tokens and alerts when the exit cost jumps or the verdict changes. Retention and the Telegram user group.
5. Share card: an image for X with the verdict and "put in $500, get back $X". Growth and Community Love.
6. x402 pay-per-check on the MCP tool, paid in USDC on Solana. AI Agents track, matches CoinGecko's own x402 push.
7. Submission: `env.example` at the root, README run-through by a fresh clone, demo video, X thread, public counters (checks run, tokens benchmarked, labels).

## Traction plan (builder can only post on X)

- Daily X post from the live board: one token that fails with its exit cost, one that holds.
- Reply to trending token threads with a Checkify link and the dollar exit cost.
- Publish the benchmark the day labels pass 50 tokens.
- Public counters on the site and in the README.
