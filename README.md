# Checkify

Checkify tells you what it costs to get out of a Solana token before you buy, and whether its market is real.

Live app: https://usecheckify.vercel.app
API: https://checkify.checkify-worker.workers.dev
Mainnet proof: a sell built by Checkify, routed through Jupiter, with the 0.3% fee paid to Checkify ([Solscan](https://solscan.io/tx/29xgdpZtwcWA3rUhRJT5MRuqTg6L4BxR8qMbeCefcZ5oMrQes7n6NEWCSDEj18oHD8DYN5W2HPjr7VruGho8uvMw))

Built for the CoinGecko API x Superteam Earn "Long Tail" hackathon. Primary track: Consumer Apps.

Data provided by CoinGecko: https://www.coingecko.com

## Screenshots

| | |
|---|---|
| ![Home: paste a token, see what a $500 buy and instant sell returns](docs/screenshots/01-home.png) | ![A failing token: $500 in, $369.43 back, with the checks that decided it](docs/screenshots/02-result-fails.png) |
| Home. Paste a token and see what comes back from a buy and an instant sell. | A failing market. Every reason, the safe exit size and the CoinGecko market data behind it. |
| ![Board: Solana tokens from the last 48 hours, each tested with $500](docs/screenshots/03-board.png) | ![Track record: every verdict graded a day later, against the base rate](docs/screenshots/04-track-record.png) |
| Board. Recent Solana tokens, each tested with a $500 buy and sell. | Track record. Every verdict graded a day later, always next to the base rate. |

## The problem

Long-tail Solana tokens often look tradable when they are not. A few wallets wash the volume, liquidity is too thin for the size you want to trade, prices differ across pools, and holders are concentrated. Rug checkers read contract settings. Jupiter shows a one-way price impact. Nobody gives a reproducible, explained answer to "is this market real, and what will it cost me if it is not?".

Checkify answers that for a token mint and a trade size in USD.

## How it differs from a chart site

DexScreener, Birdeye and GeckoTerminal show what the last trades paid. Checkify shows what you would get back if you bought now and tried to leave.

| | Chart sites | Checkify |
|---|---|---|
| Main number | Last price, liquidity, 24h volume | Dollars back from a quoted buy and sell at your size |
| Trade size | Not considered | 0.5x, 1x and 3x your size, plus the largest size that loses 5% or less (safe exit size) |
| Fake volume | Volume shown as reported | Round-trip wallets, size uniformity, turnover and pool divergence, each with a threshold and a source |
| Answer | You read the chart | A verdict (holds, caution, fails, insufficient data) with the signals that decided it |
| Accountability | None | A public benchmark that labels each verdict against what the market did 24h later |
| Choosing between two | Two charts in two tabs | Two exit receipts side by side at the same trade size |
| History | Price over time | Exit cost over time, re-quoted in the background for board tokens |
| After you buy | Price alerts | Telegram alerts when the exit cost of a watched token gets worse |
| Wallet view | Holdings at last price | What each holding returns if sold now, and which ones you cannot leave |
| Agents | Price APIs | MCP tool and pay-per-check over x402 |

## How it works

1. **Exit test (the headline number).** Checkify asks Jupiter for a buy quote of your size, then a sell-back quote for the tokens that buy would return. It does this at 0.5x, 1x and 3x your size. The result is the dollar loss of a round trip, for example "$500 in, $412 back". Quotes are timestamped and labelled "quote, not a guarantee". When Jupiter cannot sell the full bought amount back in one swap but a tiny test sell of 0.01% routes, the pool is too thin for that size; Checkify says so instead of reporting $0 back. Only when even the test sell has no route does it report no exit.
2. **Detection signals (these decide the verdict).** Checkify reads CoinGecko onchain data and the Solana mint account and scores eleven signals (nine deciding signals plus two context-only signals). Each signal has a status (pass, caution, fail, insufficient), a threshold, a plain-language reason and a source.
3. **Verdict.** The worst signal status wins. Labels:
   - **Market holds**: every signal passes.
   - **Caution**: at least one signal is borderline or could not be read.
   - **Market fails**: at least one signal fails.
   - **Insufficient data**: a gating signal (sample, liquidity and age, exit test) has no data, or three or more signals have no data, and no measured signal is borderline. A measured Caution, such as a 12% exit loss, is shown as Caution with low confidence even when other data is missing, so a real warning is never hidden behind "Insufficient data".

   Checkify never says "safe" or "scam". Market holds also needs the token and its liquidity to be at least 24 hours old. Tokens under 1 hour old never get Market holds.
4. **Confidence.** Low, medium or high, based on sample depth and how many signals were missing. The response includes the trade sample size, a source and endpoint per signal, and a timestamp.

CoinGecko's GT Score, developer holding %, holder distribution buckets, and launchpad graduation details appear in the Insiders and launch panel as context. Only the CoinGecko `is_honeypot` flag affects the verdict (through the exit test).

## Signals and thresholds

Thresholds come from `packages/core/src/policy.ts` (policy version `2026-12-13`).

| Signal | Data | Pass | Fail |
|---|---|---|---|
| Volume concentration (context only, never changes the verdict) | CoinGecko pool trades, top traders | top 5 wallets <= 40% of sampled volume | > 70% (shown as Caution) |
| Round-trip wallets | CoinGecko pool trades | <= 10% of volume | > 30% |
| Trade-size uniformity | CoinGecko pool trades | <= 25% of trades in one size bucket | > 50% |
| Volume vs liquidity turnover | CoinGecko pools | 24h volume / reserves <= 10x | > 50x |
| Cross-pool divergence | CoinGecko pools | <= 3% | > 10% |
| Holder concentration | CoinGecko top holders | top 10 <= 50% excluding pool accounts | > 80% |
| Authorities and extensions | Solana RPC mint account | mint and freeze revoked, no transfer fee or hook | freeze authority active, or permanent delegate, pausable, non-transferable or default-frozen extension |
| Liquidity and age | CoinGecko pools | reserves >= max($50,000, 20x size) and age >= 24h | reserves < 5x size |
| Sample sufficiency | CoinGecko pool trades | >= 200 trades, >= 120 minutes span (met when a pool hits the 300-trade API cap), >= 100 wallets | not a fail: missing sample gives Insufficient data |
| Exit test | Jupiter quotes, CoinGecko token info `is_honeypot` | loss <= 5% at 1x and <= 10% at 3x | loss > 15% at 1x or `is_honeypot: true` |
| Launch bundle (context only, never changes the verdict) | CoinGecko pool trades, pools | <= 10% of early buy volume in same-second, similar-size clusters (pools under 72h) | > 30% (shown as Caution) |

Calibration rules built into the engine:

- Round-trip wallets only counts wallets that trade a single pool, make at least 4 trades after dropping same-second buy and sell pairs, and end within 20% net of flat. It needs 20 trades, otherwise it reports Insufficient. When sampled pools hold at least $250,000 and a 3x round trip loses 1% or less, a share in the 10% to 30% caution band passes as market making, and a share above 30% is capped at caution instead of failing.
- Trade-size uniformity needs 50 trades of at least $1.
- Sample sufficiency treats the 120-minute span as met when any sampled pool returned the full 300 trades CoinGecko `/pools/{pool}/trades` allows. Up to three pools are sampled, and the test is per pool, so 300 trades merged from three quieter pools do not count. An active token can trade 300 times in under 20 minutes, so a short span there means heavy trading, not too little data. The trade and wallet minimums still apply. Policy `2026-12-07` and earlier marked those tokens Insufficient data.
- Pool divergence ignores pump-fun and stonkfun bonding-curve pools, pools under 1% of total reserves or under $1,000, and pools under 1% of 24h volume.
- Volume concentration and launch bundle are context only. Arbitrage and market-making bots produce high top-5 shares on healthy tokens, and launch bundle stays context only until validated by the benchmark.
- When CoinGecko `/rwas/list` lists a token (tokenized assets such as xStocks), issuer controls (freeze, permanent delegate, pausable, default frozen) and holder concentration above 80% (custodian and issuer omnibus vaults) give Caution with an explanation instead of Fail. If RPC mint authorities cannot be read for a listed RWA, the tokenized-asset context is kept at Caution and the degraded snapshot is not cached.

## Benchmark

The benchmark is a forward test. It does not backtest.

- Every live check is logged to D1 with its verdict and a snapshot hash.
- A 30-minute cron samples tokens from four rotating CoinGecko feeds: trending pools, new pools, thin high-volume megafilter pools with xStocks, and established pools (reserve at least $50k, at least 24 hours old). The established feed exists so that `holds` verdicts get labelled too, not only memecoins.
- An hourly cron labels checks that are 24 to 48 hours old. A check is labelled bad when the top pool's maximum drawdown over 24 hours exceeds 50%, or the Jupiter round-trip quote loss at the checked size exceeds 15%, or top-pool liquidity falls by more than 70%, or Jupiter has no buy route and the pool is gone or lost over 70% of its liquidity (dead token). Otherwise it is labelled ok once all three measures are known. Hourly candles use `include_empty_intervals=true` so thin pools are not dropped. A check with missing data is retried at most every 4 hours inside its window, then counted as `expiredUnlabelled` and excluded.
- Mints are split into train and held-out by the last hex digit of `sha256(mint)` (even is train, odd is held-out). Thresholds were set on the train half.
- The report is split by policy version (`current` is the live scoring policy, `allVersions` everything since 3 Dec). For each verdict it shows good and bad outcomes, split into checks decided by exit cost and checks decided by other signals. This matters because the 15% round-trip label rule matches the exit test's fail line: a fail decided by exit cost going bad is close to circular, so the useful evidence is the other-signals column and the holds row.
- It also shows the base rate (share of all labelled held-out tokens that went bad), the same confusion matrix rescored without the round-trip rule, which bad-rule fired, the count of false holds (verdict Market holds, label bad), and a 95% one-sided Clopper-Pearson upper bound on the false-hold rate. With no labelled holds the false-hold figures are reported as not measurable rather than 0.

Current state (live `GET /benchmark`, 14 Dec 2026): 628 tokens sampled over 12 days, 500 labelled, 247 of them in the held-out half. 200 of those 247 went bad within 24 hours, an 81% base rate, because the sampled universe is mostly young memecoins. Read every rate below against that base rate.

| Held-out verdict | Graded | Went bad | Without the round-trip rule |
|---|---|---|---|
| Market fails | 140 | 129 (92%) | 100 (71%) |
| Caution | 79 | 53 (67%) | 53 (67%) |
| Not verified | 22 | 18 (82%) | 18 (82%) |
| Market holds | 6 | 0 | 0 |
| All tokens | 247 | 200 (81%) | 171 (69%) |

- Market fails decided by exit cost went bad 77 of 77 times. That is close to circular, since the 15% round-trip label rule matches the exit test's fail line. Market fails decided by other checks went bad 52 of 63 times (83%), about the 81% base rate.
- With the round-trip rule removed, Market fails went bad 71% of the time against a 69% base rate. So far the verdict measures what leaving costs today. It does not yet show that it predicts a later price or liquidity collapse better than the base rate.
- Market holds: 6 graded, none bad. That is too few to judge: the 95% upper bound on the false-hold rate is 39%.
- 70 sampled tokens could not be graded (missing data) and are left out.

The current scoring policy `2026-12-13` started on 13 Dec, so its own section is empty until its first checks are 24 hours old; the figures above cover policies `2026-12-03`, `2026-12-05` and `2026-12-07`. The live page is the source of truth for these numbers: https://usecheckify.vercel.app/#/benchmark. `bench/REPORT.md` is an older offline run of cohort 1 (3 Dec) under the first labeller and is kept for reference only.

## How Coingecko API is used

Checkify uses the CoinGecko Pro API base `https://pro-api.coingecko.com/api/v3`, authenticated with the `x-cg-pro-api-key` header. The key lives only in Worker secrets.

Onchain endpoints, all under `/onchain` (network `solana`):

| Endpoint | Feeds |
|---|---|
| `/tokens/{mint}/info` | token name, symbol, GT Score and sub-scores, developer address and holding %, holder distribution, launchpad graduation status, `is_honeypot` flag, and `coingecko_coin_id` for the tokenized-asset lookup |
| `/tokens/{mint}/pools?page=1` | pool list with price, reserves, 24h volume and creation time: liquidity and age, turnover, cross-pool divergence, token age |
| `/pools/{pool}/trades` (top 3 pools by reserves) | wallet, side, USD size and timestamp per trade: round-trip wallets, size uniformity, volume concentration, launch bundle, sample sufficiency, and the wallet chart in the web app |
| `/tokens/{mint}/top_traders?traders=50` | fallback for volume concentration when no trade sample exists |
| `/tokens/{mint}/top_holders?holders=40` | holder concentration, with pool and program-owned accounts excluded |
| `/trending_pools`, `/new_pools`, `/onchain/pools/megafilter`, and `/onchain/search/pools` | 30-minute cohort scanner that feeds the live market board and forward-test benchmark (trending pools paired with rotating new pools, high-volume thin-liquidity megafilter pools, and Solana xStock RWAs) |
| `/tokens/multi/{addresses}` | token symbols and names for the wallet portfolio exit check |
| `/onchain/simple/networks/solana/token_price/{addresses}` | paper USD valuation for up to 200 holdings in the portfolio exit check, compared against instant Jupiter sell quotes |
| `/onchain/wallets/{wallet_address}/pnl?networks=solana` | realized and paper unrealized wallet PnL on the Portfolio page, contrasted with live Jupiter exit loss |

Other endpoints:

| Endpoint | Feeds |
|---|---|
| `/rwas/list` | tokenized real-world asset lookup (xStocks and similar) so issuer controls give Caution instead of Fail. Cached 24 hours per Worker isolate |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | forward-test labelling: 24h maximum drawdown |
| `/onchain/networks/solana/pools/{pool}` | forward-test labelling: change in top-pool reserves |

Credit budget. An uncached check makes up to 7 CoinGecko calls (info, pools, top holders, top traders, up to 3 pool trade calls), plus one `/rwas/list` call per isolate per day. Each forward-test label costs 2 calls. At 1 credit per call this is about 7 credits per check. The per-call cost of onchain endpoints was not confirmed from response headers, which carry no credit counters.

Caching and limits:

- Responses are cached per mint and size for 60 seconds in D1, so repeated checks cost no credits.
- Uncached checks are capped at 10 per minute and 100 per day per client (IPv6 clients are grouped by /64), and 60 per minute and 1,500 per day globally.
- The user's browser never sees the CoinGecko key. All calls go through the Worker.
- Pool trades are capped at 300 per call, so the sample covers the most recent trades only.

Attribution: every screen in the web app says "Data provided by CoinGecko" and links to https://www.coingecko.com. Every `/check` response carries an `attribution` field. The MCP tool output ends with the same attribution. The app shows derived verdicts and a trade sample for the wallet chart, not full raw datasets, and the MCP tool returns verdicts and reasons only.

## How Solana is used

- **Token mints.** The input is a Solana token mint address. Checkify resolves pools, trades and holders for it on the `solana` network.
- **SPL and Token-2022 mint accounts via RPC.** Checkify calls `getAccountInfo` (jsonParsed) on the mint. It reads the mint authority, the freeze authority and, for Token-2022 mints (owner `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`), the extension list. It flags transfer fee, transfer hook, mint close authority, confidential transfer, permanent delegate, pausable, non-transferable and default-frozen extensions, and any extension it does not recognize.
- **Holder classification via RPC.** `getMultipleAccounts` reads the owner program of each top holder, so pool vaults and other program-owned accounts do not count as concentrated holders.
- **Jupiter quotes for the exit test.** Six quotes per check (buy and sell at 0.5x, 1x, 3x) against USDC, with the route (DEX labels) recorded for each leg.
- **Portfolio exit check.** Users connect any Wallet Standard Solana wallet or paste a Solana address. The check itself is read-only. When the connected wallet is the one being checked, each quoted row gets a **Sell to USDC** button that builds a signed-in-wallet Token -> USDC sale of the main token account balance. The Worker reads SPL holdings through Jupiter Ultra `/ultra/v1/holdings/{owner}`, values them with CoinGecko prices, and quotes selling each of the top 15 balances straight to USDC.
- **Non-custodial swap.** After a check, the user can swap from the web app. The transaction is built for the user's own wallet and signed there. Checkify never holds keys or funds. The platform fee is 30 bps, the same for every verdict. The Worker's `POST /swap/build` gets the route from Jupiter's Swap API v2 `/build` (buys: SOL in, the checked token out, fee taken in wSOL; portfolio exits with `side: "sell"`: the token in, USDC out, fee taken in USDC), compiles a v0 transaction, and the web app sends it to the wallet through Wallet Standard `signAndSendTransaction`. If `FEE_WALLET` is unset or its wSOL (buy) or USDC (sell) token account does not exist, the swap is built with no fee and the app says so.
- **Solana Actions (Blinks).** `GET /actions/check?mint=<mint>&size=<usd>` returns a Blink with the verdict and plain-dollar exit line. Buy buttons ($25, $100, $500, custom) appear only on `holds` and `caution`; `POST` re-checks the verdict and returns an unsigned Jupiter buy transaction. The share card links to it through dial.to.
- **MCP and x402 USDC payments for agents.** `check_token` lets an agent check a mint before it trades, and `GET /x402/check` settles 0.01 USDC on Solana mainnet (`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`) per paid call via x402 v2.

## Architecture

```
web (Vite + React on Vercel / Cloudflare static assets)
   |  GET /quote, /check, /portfolio, /board, /history, /benchmark
   |  POST /swap/build (buy or sell)
   v
Worker (Hono) ---------------------------------------------+
   |  POST /mcp (check_token, stateless Streamable HTTP)    |
   |  GET  /x402/check (0.01 USDC on Solana via PayAI)      |
   |  POST /telegram/webhook (@Checkify_SOL_Bot)            |
   |  GET/POST /actions/check, GET /actions.json (Blinks)   |
   |                                                        |
   |  performCheck(mint, size)                              |
   |    1. D1 response cache (60 s)                         |
   |    2. D1 rate limits (client /64 and global)           |
   |    3. fetchSnapshot  (packages/data)                   |
   |         CoinGecko onchain  -> info, pools, trades,     |
   |                               top traders, top holders,|
   |                               /rwas/list               |
   |         Solana RPC         -> mint account, holders    |
   |         Jupiter quotes     -> exit test, 3 sizes x 2   |
   |    4. score(snapshot)      (packages/core, pure)       |
   |    5. log result + snapshot hash -> D1 `checks`        |
   v                                                        |
Crons:                                                      |
  */15  -> Telegram watch alerts + board exit-cost tracking |
  */30  -> cohort scan (trending + rotating new pools,     |
           megafilter, xStock search) -> D1 `checks`       |
  hourly-> purge expired rows + 24-48h outcome labelling ---+
```

Repo layout:

| Path | Role |
|---|---|
| `packages/core` | deterministic 11-signal scoring, safe exit size, no I/O, policy thresholds, verdict rules |
| `packages/data` | CoinGecko, Jupiter and Solana RPC clients, fixture record and replay |
| `packages/bench` | cohort builder, outcome labelling, train and held-out evaluation |
| `apps/worker` | Hono API, swap builder, portfolio exit check, MCP, x402, Telegram bot, D1 log, crons |
| `apps/web` | Vite and React app (check, compare, live board, portfolio, how it works, benchmark, safety) |
| `apps/extension` | Chrome extension (Manifest v3) for pump.fun and DexScreener Solana pages |
| `bench/` | benchmark cohorts and report output |
| `fixtures/` | recorded HTTP and snapshots for tests |

## MCP usage

Endpoint: `POST https://checkify.checkify-worker.workers.dev/mcp`. The server is stateless, so there are no sessions. Two tools: `check_token` with `mint` (required) and `sizeUsd` (optional, default 500, range 10 to 100,000), and `resolve_token` with `query` (a link, pool address, ticker or name), which returns a mint or a ranked list of candidates.

JSON-RPC call with curl:

```bash
curl -s https://checkify.checkify-worker.workers.dev/mcp \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "check_token",
      "arguments": {
        "mint": "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        "sizeUsd": 500
      }
    }
  }'
```

List the tools:

```bash
curl -s https://checkify.checkify-worker.workers.dev/mcp \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Client configuration for a Streamable HTTP client (Claude Code style):

```json
{
  "mcpServers": {
    "checkify": {
      "type": "http",
      "url": "https://checkify.checkify-worker.workers.dev/mcp"
    }
  }
}
```

Or from the Claude Code CLI:

```bash
claude mcp add --transport http checkify https://checkify.checkify-worker.workers.dev/mcp
```

The tool returns the verdict, confidence, the exit test per multiplier, each signal with status, value, threshold and reason, the sample size, the timestamp, and the CoinGecko attribution. It returns no raw CoinGecko datasets. An agent should treat `fails` and `insufficient` as a reason not to trade.

### Paid checks for agents (x402)

`GET /x402/check?mint=<mint>&size=<usd>` returns the same body as `/check`, but it is paid per call with [x402](https://github.com/coinbase/x402) instead of the free per-IP limits. `/check` and the MCP tool stay free. The global daily CoinGecko cap still applies.

- Price: 0.01 USDC (`amount` `10000`, 6 decimals) on Solana mainnet, scheme `exact`, x402 version 2.
- Network: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`. Asset: USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`. `payTo`: the `FEE_WALLET` (its USDC token account must exist).
- Facilitator: [PayAI](https://docs.payai.network) at `https://facilitator.payai.network` by default, override with `X402_FACILITATOR_URL`. The facilitator pays the Solana network fee; `extra.feePayer` in the requirements is read from its `/supported` endpoint.

Flow:

1. Call without payment. The worker answers `402` with the `PaymentRequired` object as JSON and base64 in the `PAYMENT-REQUIRED` header.
2. The client builds a partially signed USDC `TransferChecked` transaction for one entry of `accepts`, and resends the request with the base64 `PaymentPayload` in `PAYMENT-SIGNATURE` (the v1 name `X-PAYMENT` is also read).
3. The worker calls the facilitator `/verify`, runs the check, then `/settle`. Only after settlement succeeds does it return `200` with the result and the base64 settlement in `PAYMENT-RESPONSE` and `X-PAYMENT-RESPONSE`. If settlement fails, the answer is `402` with the reason and no result. If the check itself fails (404, 429, 502), nothing is settled.

```bash
curl -i "https://checkify.checkify-worker.workers.dev/x402/check?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&size=500"
```

Any x402 v2 client with Solana (SVM) support can pay, such as the client libraries in the coinbase/x402 repository.

## Telegram bot

[@Checkify_SOL_Bot](https://t.me/Checkify_SOL_Bot) runs the same check in Telegram and can watch the exit cost for you.

| Command | What it does |
|---|---|
| `/check <token> [size]` | verdict, "put in $500, get back $X" at 1x and 3x, up to three deciding reasons, confidence, and a link to the full check. `<token>` can be a mint, a pump.fun, DexScreener or Birdeye link, or a ticker (several matches come back as buttons). Pasting a mint or a link does the same. `size` is USD, default 500 |
| `/watch <mint> [size]` | stores the current 1x exit loss and verdict as a baseline. The "Watch exit cost" button under a check does the same |
| `/unwatch <mint>` | stops alerts for that token. Alerts also carry an Unwatch button |
| `/list` | the watches in this chat |
| `/start`, `/help` | short help |

Checks from the bot share the per-client limits of `/check`, keyed by chat id instead of IP. A chat can watch 10 tokens and the bot watches at most 500 in total.

Alerts. A cron every 15 minutes re-quotes the watches that were checked longest ago with a Jupiter 1x round trip only (buy, then sell; no CoinGecko calls). It sends an alert when the 1x exit loss is 5 points or more above the baseline, crosses 15%, or Jupiter finds no sell route. The alert shows the old and new loss, a re-check link and an Unwatch button. After an alert the baseline moves to the new value, and a watch alerts at most once every 6 hours. A run stays within 40 subrequests: one D1 read, then per watch two quotes (four if the keyless Jupiter endpoint fails and the keyed one is tried), one D1 write, and one Telegram message when it alerts. That is 3 subrequests per watch normally and 6 at worst, so a run re-quotes up to 12 watches (37 subrequests), or 6 in the worst case.

Set the webhook after deploying. Put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in `apps/worker/.dev.vars` and as worker secrets, then:

```bash
cd apps/worker
node scripts/set-telegram-webhook.mjs      # optional argument: another webhook URL
```

The script calls `setWebhook` for `https://checkify.checkify-worker.workers.dev/telegram/webhook` with the secret token and `allowed_updates` `message` and `callback_query`, registers the command list, and prints `getWebhookInfo` without the token or secret. The worker rejects webhook calls whose `X-Telegram-Bot-Api-Secret-Token` header does not match.

## REST API

| Route | Description |
|---|---|
| `GET /check?mint=<mint>&size=<usd>` | full check. `size` defaults to 500, range 10 to 100,000. Errors: 400 invalid mint or size, 404 no pools, 429 rate limited (`retry-after` header), 502 upstream error |
| `GET /quote?mint=<mint>&size=<usd>` | only the Jupiter round trips at 0.5x, 1x and 3x, in about 2 seconds. A `/check` at the same mint and size within 60 seconds reuses them. 30 per minute per IP, 120 uncached per minute globally |
| `GET /resolve?q=<text>` | turns a pump.fun, DexScreener, Birdeye, GeckoTerminal, Solscan or Jupiter link, a pool address, or a ticker into a mint. Returns `{ mint, via }` or `{ matches: [{ mint, symbol, name, reserveUsd, dex }] }`; 404 when nothing matches |
| `GET /portfolio?owner=<address>` | read-only Solana wallet check: CoinGecko paper value vs instant Jupiter sell-back return for the top 15 holdings, plus CoinGecko wallet PnL. Rows include `raw` (total) and `sellRaw` (main token account balance a one-transaction sale can spend) |
| `GET /board?filter=<all\|fails\|holds\|caution\|rwa\|insufficient>&limit=<n>` | latest verdicts and 0.5x/1x/3x exit curves for tokens sampled in the last 48 hours (`all` ranks quoted verdicts ahead of unquoted `insufficient` rows) |
| `GET /history?mint=<mint>` | the last 7 days of checks and background exit re-quotes for one token, up to 96 points |
| `GET /stats` | public counters: checks, tokens, labels, swaps built, portfolio checks, Telegram checks, watches |
| `POST /swap/build` | builds an unsigned non-custodial Jupiter Swap v2 transaction with flat 30 bps platform fee. Buy: `{ mint, sizeUsd, userPublicKey }` (SOL to token). Sell: `{ side: "sell", mint, amount, userPublicKey }` (raw token amount to USDC) |
| `GET /actions/check?mint=<mint>&size=<usd>` | Solana Action (Blink) metadata: verdict, exit line, buy buttons only on `holds` and `caution` |
| `POST /actions/check?mint=<mint>&size=<usd>` | body `{ account }`; returns `{ type: "transaction", transaction }` for a buy, 403 on `fails` or `insufficient` |
| `GET /actions.json` | Actions rules file for the API domain |
| `GET /x402/check?mint=<mint>&size=<usd>` | paid check for agents (0.01 USDC on Solana mainnet via x402 v2, no per-IP rate limit) |
| `POST /telegram/webhook` | Telegram updates, needs the webhook secret header |
| `GET /benchmark` | forward-test summary: days sampled, labelled count, expired unlabelled count, and for the current policy and all versions the held-out base rate, confusion matrix split by exit cost vs other signals, the matrix rescored without the round-trip rule (`withoutRoundTrip`), bad-rule counts, false holds and 95% upper bound |
| `POST /mcp` | MCP, tools `check_token` and `resolve_token` |
| `GET /health` | `{"ok":true}` |

```bash
curl "https://checkify.checkify-worker.workers.dev/check?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&size=500"
```

## Browser extension

`apps/extension` adds a **Check exit** button to pump.fun coin pages and DexScreener Solana pages that shows the exit analysis in a panel on the page. It reads only the page URL and asks the public DexScreener API which token a pair belongs to. The source manifest is version 0.4.3. The latest published download is [checkify-extension-0.4.2.zip](https://github.com/alexcsl/checkify/releases/tag/extension-v0.4.2); see [apps/extension/README.md](apps/extension/README.md).

## Run locally

Requirements: Node 22 or newer, pnpm 10 (`packageManager` is `pnpm@10.18.3`).

```bash
pnpm install
cp .env.example .env
pnpm test
pnpm typecheck
```

`pnpm test` runs the Vitest suite (core signals, adversarial scenarios, worker routes, MCP, labelling) against recorded fixtures. It needs no API key and no network.

API keys:

- `COINGECKO_API_KEY`: a CoinGecko Analyst key is needed for top traders and top holders. A Demo key will run the checks but the top-traders and top-holders endpoints may be unavailable, which lowers confidence. Pool trades and token info need a Basic plan or above. Note that the Analyst key issued for the hackathon expires on 31 Dec 2026. Onchain calls go to `pro-api.coingecko.com`, so the key must be a Pro-API key.
- `JUPITER_API_KEY`: optional. Quotes first try the keyless endpoint and fall back to the keyed endpoint.
- `SOLANA_RPC_URL`: any Solana mainnet RPC. The public endpoint in `.env.example` works but is rate limited.
- `SOLANA_RPC_FALLBACK_URL`: optional second RPC, tried when the primary fails or returns a JSON-RPC error.

Run the worker:

```bash
cd apps/worker
cp .dev.vars.example .dev.vars        # fill in COINGECKO_API_KEY, SOLANA_RPC_URL, optional JUPITER_API_KEY
pnpm db:migrate:local                 # applies apps/worker/migrations to the local D1
pnpm dev                              # wrangler dev, default http://localhost:8787
```

Run the web app against the local worker:

```bash
cd apps/web
VITE_API_URL=http://localhost:8787 pnpm dev      # PowerShell: $env:VITE_API_URL="http://localhost:8787"; pnpm dev
```

Without `VITE_API_URL` the web app runs in demo mode on recorded examples, with no key needed. The example tokens on the check page work offline. Other mints need the API.

Benchmark scripts (need `.env` at the repo root with `COINGECKO_API_KEY`):

```bash
pnpm --filter @checkify/bench cohort    # build and score a candidate cohort, write bench/cohorts/
pnpm --filter @checkify/bench label     # label cohort entries after 24 hours
pnpm --filter @checkify/bench eval      # train and held-out evaluation, writes bench/REPORT.md
```

## Deploy

From `apps/worker`:

```bash
# 1. Create the D1 database, then put the returned database_id in apps/worker/wrangler.jsonc
pnpm exec wrangler d1 create checkify

# 2. Apply migrations to the remote database
pnpm db:migrate:remote

# 3. Set secrets
pnpm exec wrangler secret put COINGECKO_API_KEY
pnpm exec wrangler secret put SOLANA_RPC_URL
pnpm exec wrangler secret put JUPITER_API_KEY     # optional
pnpm exec wrangler secret put FEE_WALLET          # wallet that owns an existing wSOL token account for the fee
pnpm exec wrangler secret put TELEGRAM_BOT_TOKEN   # optional, for the Telegram bot
pnpm exec wrangler secret put TELEGRAM_WEBHOOK_SECRET

# 4. Deploy the worker (API, MCP and the crons)
pnpm run deploy
```

Web app. Set `VITE_API_URL` in `apps/web/.env.production` to your worker URL, then build and deploy as static assets:

```bash
pnpm --filter @checkify/web build

# Vercel (production at https://usecheckify.vercel.app)
VERCEL_TOKEN=... pnpm --filter @checkify/web deploy:vercel

# or Cloudflare static assets
cd apps/worker
pnpm exec wrangler deploy --config ../web/wrangler.jsonc
```

## Business model

- Checks are free.
- Swaps made through Checkify carry a flat 30 bps platform fee. The fee is the same for every verdict, so it does not give Checkify a reason to bias a verdict toward "holds".
- Agents can pay 0.01 USDC per check over x402 instead of using the free per-IP limits. This sells Checkify's own analysis and quotes; raw CoinGecko data is never resold.
- Non-custodial. The user signs in their own wallet.

## Limits and known gaps

- A verdict describes the market at the time of the check. It is not a prediction and not financial advice.
- Exit-test quotes are quotes, not a guarantee. Jupiter re-quotes at swap time and the price may differ.
- The 14 Dec benchmark covers 12 days and 628 sampled tokens. It has 500 labels, 70 expired unlabelled tokens and an 81% bad-token base rate. Six held-out Market holds had no bad outcomes, but the 95% upper bound is still 39%. Current rules, policy 2026-12-13, have no 24-hour grades yet. Without the round-trip rule, 69% of tokens went bad; read the verdict results against the 81% base rate.
- The label rule (50% drawdown, 15% round-trip loss, 70% liquidity drop) is a choice, and a different rule would change the numbers.
- Pool trades are capped at 300 per call with no pagination. Busy tokens are judged on the most recent trades only.
- Holder concentration excludes pool accounts: known pool addresses, Jupiter route accounts, the Raydium v4 and CPMM authorities, and accounts owned by a program. Tokens held in the Streamflow and Jupiter Lock programs count as holders, since locked team supply is still concentration. Other lockers or escrow programs are treated as pools and can hide concentration. If the RPC owner lookup fails the signal is Insufficient data instead of a guess.
- CoinGecko holder data is empty for very new tokens. New tokens under 1 hour old get Insufficient data.
- Exit-test quotes use Jupiter's v1 quote endpoint on `lite-api.jup.ag` first, then `api.jup.ag` with a key. Jupiter documents v1 as superseded by Swap API v2, and the keyless endpoint can change or be rate limited.
- Rate limits protect the CoinGecko credit budget (see above). Heavy use returns 429.
- The platform fee is verified by an executed mainnet swap. On 14 Dec 2026 a portfolio sell built by Checkify swapped 260,973 BONK to 0.4958 USDC through Jupiter, and the Checkify USDC fee account received 0.001487 USDC, exactly 30 bps: [Solscan](https://solscan.io/tx/29xgdpZtwcWA3rUhRJT5MRuqTg6L4BxR8qMbeCefcZ5oMrQes7n6NEWCSDEj18oHD8DYN5W2HPjr7VruGho8uvMw). An earlier mainnet simulation (3 Dec) matched: `apps/worker/scripts/simulate-swap-fee.mjs` builds a $10 BONK swap through a local Worker with `FEE_WALLET` set and reads the fee account before and after (475,421 of 158,473,695 input lamports, 30.00 bps).
- The public `api.mainnet-beta.solana.com` RPC returns 403 to Cloudflare Workers, both deployed and under `wrangler dev`. The example config uses PublicNode's free endpoint; a keyed provider (Helius, Triton) is better under load.
- CoinGecko API terms for the MCP tool and the swap fee were sent to CoinGecko support on 3 Dec 2026. A reply is pending.
- Checkify does not support chains other than Solana.

## Attribution

Market data: [Data provided by CoinGecko](https://www.coingecko.com)

Quotes: Jupiter. Chain data: Solana RPC.
