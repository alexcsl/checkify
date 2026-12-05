# Checkify: plan to win (4 Dec 2026)

Sources: Long Tail Superteam Earn track pages (4 Dec), CoinGecko MCP Hackathon 2025 winners, Colosseum Breakout/Cypherpunk/Frontier winners, Helius Redacted winners, and live production audit on 4 Dec 2026.

## Track decision

**Primary track: Consumer Apps** ("Long Tail: Consumer Apps with Coingecko Data").

The Superteam Earn Consumer Apps brief explicitly calls for practical everyday apps (wallet companions, browser extensions, Telegram bots, Blinks) that hide heavy data work behind jargon-free answers, and names "pre-swap token check" as its first example. Checkify already delivers every piece of that brief: a plain-dollar exit receipt, a Chrome extension on pump.fun and DexScreener, a Telegram bot with watch alerts, a wallet exit companion that can sell a holding to USDC, a Solana Blink, and a one-click non-custodial swap.

**Secondary track: Trading & Financial Markets** only if Superteam Earn permits submitting one project to multiple tracks. Do not pitch AI Agents or Analytics as primary tracks; both require dedicated autonomous agents or finished research studies to beat specialist entries.

## What judges check

- Hard rules: CoinGecko API data is core, built natively on Solana, API keys server-side only, "Powered by CoinGecko" attribution on every data surface, README sections "How Coingecko API is used" and "How Solana is used", `.env.example`, judge can run it end-to-end, demo video under 3 minutes, live demo URL, X post tagging `@coingecko_api` and `@superteam`.
- "A recipe with a new skin won't be considered for prizes."
- Organizer-highlighted CoinGecko endpoints and themes: `tokens/{address}/info`, `trending_pools`, `pools/megafilter`, `wallets/{address}/pnl`, `/rwas/list` (tokenized stocks, ETFs, commodities), webhooks, x402, MCP.
- Past winners turn analysis into action, ship real user touchpoints, and show real numbers instead of empty states.

## Already shipped (as of 4 Dec 2026)

1. Core 11-signal scoring engine (`packages/core`), 414 fixture and adversarial tests, and Jupiter 0.5x/1x/3x exit test with safe exit size.
2. Live web app on Vercel (`https://usecheckify.vercel.app`) with animated hero exit receipt, interactive trade-size slider, quote-first loading (`/quote`), sticky summary, compare page, exit cost history chart, X share card, and wallet swap via Jupiter Swap v2 with 30 bps fee.
3. Insider panel (`developer_holding_percentage`, holder distribution, launchpad graduation, honeypot flag, GT Score breakdown, launch bundle).
4. Portfolio exit check (`/portfolio`): connect a wallet or paste an address to see paper value vs instant Jupiter sell-back return.
5. Live market board (`/board`) sampled every 30 minutes from CoinGecko trending pools plus a rotating feed of new pools, `pools/megafilter` and xStock pool search, with filter chips including Tokenized stocks and assets.
6. Chrome extension v0.4.2 (`apps/extension`): prefetches `$500` check on pump.fun and DexScreener Solana pages, shows verdict on the button, opens on-page exit panel.
7. Telegram bot (`@Checkify_SOL_Bot`): `/check`, `/watch`, `/unwatch`, `/list`, and 15-minute exit-cost alert cron.
8. MCP endpoint (`POST /mcp`, tool `check_token`) and paid x402 endpoint (`GET /x402/check`, 0.01 USDC on Solana mainnet via PayAI).
9. Forward-test cohort logging and hourly 24h outcome labelling cron (`apps/worker/src/label.ts`).

## Remaining blockers and build order (4 Dec to 15 Dec)

### P0: Fix live bugs and empty states

1. **[Done 4 Dec] Solana RPC resilience and RWA fallback (`packages/data/src/snapshot.ts`, `packages/core/src/signals.ts`, `apps/worker/src/check.ts`):** Added transient RPC retry plus optional `SOLANA_RPC_FALLBACK_URL`, skipped caching `market:${mint}` and check responses when RPC mint authorities are `"unknown"`, and preserved the `/rwas/list` explanation in `authorities` when RPC fails. Still recommended: set a keyed Solana RPC secret (`SOLANA_RPC_URL` or `SOLANA_RPC_FALLBACK_URL`) in Cloudflare Worker secrets.
2. **[Done 4 Dec] RWA holder concentration and board sampling (`packages/core/src/signals.ts`, `apps/worker/src/cohort.ts`):** Capped `holder_concentration` at `caution` (not `fail`) for verified CoinGecko RWAs (`rwaAssetType !== null`), and rotated `/onchain/search/pools?query=xStock&network=solana` into the 30-minute cohort cron so `GET /board?filter=rwa` fills with live tokenized stocks.
3. **[Done 4 Dec] Board signal quality (`apps/worker/src/board.ts`, `apps/web/src/pages/BoardPage.tsx`):** Ranked quoted decided verdicts ahead of unquoted `insufficient` rows on `filter=all` and added an `Insufficient data` filter chip.
4. **[Done 4 Dec] Benchmark labels and plain-English summary (`bench/REPORT.md`, `apps/web/src/pages/BenchmarkPage.tsx`):** Labelled cohort 1 (63 of 80 known outcomes; held-out `fails` 8/17 bad vs `caution` 3/14 bad) and added an outcome summary banner above the confusion matrix. Remaining: confirm D1 hourly labelling populates live `/benchmark` once the 24h window passes (`2026-12-04T13:30Z`) and accumulate labelled `holds`.
5. **[Open] Real mainnet transaction proofs:** Execute one small real swap through the live UI (`FEE_WALLET` 30 bps transfer) and one real `0.01 USDC` call to `/x402/check`, then link both Solscan transactions in `README.md`.

### P1: High-leverage winning upgrades (5 Dec to 11 Dec)

6. **[Done 4 Dec] Portfolio upgrades (`apps/worker/src/portfolio.ts`, `apps/web/src/pages/PortfolioPage.tsx`, `apps/worker/src/swap.ts`):** Done: one-click sample wallet buttons ("Active trader", "xStock holder") and CoinGecko `/onchain/wallets/{address}/pnl?networks=solana` integration showing realized + paper unrealized PnL vs after-exit unrealized PnL. Also done: `Token -> USDC` exit sells (`POST /swap/build` with `side: "sell"`, fee in USDC) from a Sell to USDC button on quoted rows when the connected wallet is the checked wallet. Only the main associated token account balance (`sellRaw`) is sold in one transaction.
7. **[Done 4 Dec] CoinGecko `pools/megafilter` trap feed (`apps/worker/src/cohort.ts`):** Rotated `/onchain/pools/megafilter?networks=solana&sort=h24_volume_usd_desc&reserve_in_usd_min=5000&reserve_in_usd_max=100000` into the 30-minute cohort scanner.
8. **[Done 4 Dec] Consumer Apps clincher:** Solana Action endpoints `GET/POST /actions/check` and `GET /actions.json` (buys only on `holds` and `caution`, POST re-gates on a recent verdict), an Open as Blink link on the share card via dial.to, and `.github/workflows/extension-release.yml`, which zips `apps/extension` to GitHub Releases on tag `extension-v<version>`. Deployed 4 Dec; tag `extension-v0.4.2` pushed 5 Dec. Remaining: optionally register the Action with Dialect so X unfurls it.

### 5 Dec review round (done and deployed)

Three reviews (trader and judge UX, backend correctness, judge grill) and two validation passes led to:

- **Verdict safety:** a sell Jupiter rejects after a good buy now counts as a 100% loss. An RPC outage makes authorities unknown, not pass. Holder exclusion counts Streamflow and Jupiter Lock accounts as holders. xStocks are detected by their Backed issuer authorities. A tiny stale pool cannot fail divergence alone. Holder owner lookups are batched in tens, because PublicNode caps `getMultipleAccounts` at 10 (before this, the lookup always failed in production). The policy version is now `2026-12-05`.
- **Benchmark honesty:** OHLCV requests include empty intervals and there is a dead-token rule. Label retries back off. Results are split by policy version and by exit cost vs other signals, with base rate and bad-rule counts. `falseHolds` is null when there are no holds. A new established-pool feed samples deeper markets so `holds` get labelled. The page is renamed Track record.
- **Input:** `GET /resolve` accepts pump.fun, DexScreener, Birdeye, GeckoTerminal, Solscan and Jupiter links, pool addresses and tickers. It is wired into the web input, the Telegram bot and the new MCP tool `resolve_token`.
- **Web:** cents on every dollar figure, and the exit is shown before the verdict on cards. Fee disclosure, a buy button near the receipt, a collapsed mobile bar, Check / Board / Portfolio / More nav, Copy link, freshness labels, plain-English copy and Safety page sell copy. Extension 0.4.2 adds a context block and cents.
- **Abuse limits:** Blink limits apply per account and per IP (looser IP limit for shared proxies). `/resolve` has global caps. Paid x402 checks count toward the daily budget, claim after verify and cache after settle. Fetches have timeouts.
- **Still open, owner only:**
  - A keyed Solana RPC. The public one returns 429 to Cloudflare, so holder owners often cannot be read. Holder concentration then passes only when it passes even with unknown accounts counted, otherwise it shows Insufficient data.
  - Real mainnet buy, sell and x402 transactions linked on Solscan.
  - Demo video and X post (`docs/demo-script.md`, `docs/x-post.md`).
  - Dialect registration.

### P2: Traction, video, and submission (daily through 15 Dec)

- Daily X post from the live board using the built-in Exit Receipt PNG: one failing token with its dollar exit loss, one token that holds.
- Reply to trending Solana token threads with a Checkify deep link and the dollar exit cost.
- Get 15 to 30 real traders to run checks, try `/portfolio`, install the extension, and set Telegram `/watch` alerts so public counters (`GET /stats`) show real organic adoption.
- Publish the benchmark thread once labelled tokens pass 50.
- Record the under-3-minute demo video from `docs/demo-script.md` (13 to 14 Dec) and submit on Superteam Earn before 15 Dec 12:00 UTC.
