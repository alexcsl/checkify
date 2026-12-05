# Checkify: PLAN

Supersedes docs/idea-v3.md. Hackathon: Long Tail (CoinGecko API x Superteam Earn). Primary track: Consumer Apps (secondary: Trading & Financial Markets only if multi-track entry is permitted). Deadline 15 Dec 2026 23:59 UTC (16 Dec 06:59 WIB). Target submission: 15 Dec 12:00 UTC. Last updated: 4 Dec 2026.

## 1. Problem and user

Long-tail Solana tokens often look tradable when they are not. Volume is washed by a few wallets, liquidity is too thin for the buyer's size, prices differ across pools, and holders are concentrated. Rug checkers look at contract settings; Jupiter shows a one-way price impact and an opaque score. Nobody gives a reproducible, explained answer to "is this market real, and what will it cost me if it is not?".

Target user, in order: (a) a retail trader pasting a mint before buying, (b) a Telegram user wanting the same check in chat, (c) an AI agent calling a tool before it trades.

Pitch: Checkify tells you if a Solana token's market is real, and what it would cost you to find out the hard way.

## 2. Product

Input: token mint and trade size in USD. Output: a verdict with reasons, confidence, sample size, a source per signal, and a timestamp.

Verdicts: Market holds / Caution / Market fails / Insufficient data. Never "safe" or "scam". The verdict is the worst status across signals; any missing required input caps it at Caution or Insufficient data.

Detection signals (decide the verdict):
| Signal | Data | Market holds requires | Market fails when |
|---|---|---|---|
| Volume concentration | CoinGecko pool trades (all pools), top traders | top 5 wallets <= 40% of sampled volume | > 70% |
| Round-trip wallets | pool trades (same wallet buys and sells in window) | < 10% of volume | > 30% |
| Trade-size uniformity | pool trades | no dominant repeated size cluster | cluster > 50% of trades |
| Volume vs liquidity turnover | pools | 24h volume / reserve <= 10x | > 50x |
| Cross-pool divergence | pools | < 3% | > 10% |
| Holder concentration | token info distribution, top holders (max 40) | top 10 <= 50% excluding pools | > 80% |
| Authorities and extensions | token info, Solana RPC mint account | mint and freeze revoked, no transfer fee or hook | freeze authority active |
| Liquidity and age | pools, token info | reserve >= max($50k, 20x size), age >= 24h | reserve < 5x size |
| Sample sufficiency | pool trades | >= 200 trades, >= 2h span, >= 100 wallets | n/a (else Insufficient data) |
| Exit test | Jupiter quotes, token info `is_honeypot` | loss <= 5% at 1x, <= 10% at 3x | loss > 15% at 1x, or CoinGecko flags a honeypot |
| Launch bundle (context only) | pool trades, pools | <= 10% of early buy volume in same-second, similar-size clusters | > 30% (capped at Caution while context only) |

GT Score is shown as context, not used to decide. The Insider panel shows developer holding %, holder distribution, launchpad and graduation status, the honeypot flag and GT Score details from `tokens/{address}/info` (no extra calls).

Calibration decisions (3 Dec, from 5 recorded tokens and the day-1 spikes):
- Volume concentration is context only: shown, but excluded from the verdict. On BONK, JUP and WIF, arbitrage and market-making bots produce up to 92% top-5 share.
- Round-trip wallets is a deciding wash discriminator: only wallets trading a single pool, with at least 4 trades after dropping same-second buy+sell sandwich pairs, and a net position within 20% of gross. Blue chips score 0.4 to 3.9%; fake markets score 100%. Needs 20 trades, otherwise Insufficient. The benchmark decides whether the 10/30% bands hold.
- Size uniformity needs 50 trades of at least $1.
- Divergence ignores pump-fun and stonkfun bonding-curve pools (stale after graduation), pools under 1% of total reserves or under $1,000, and pools under 1% of 24h volume.
- Tokenized assets: when CoinGecko `/rwas/list` lists the token (xStocks and similar), issuer controls (freeze, permanent delegate, pausable, default frozen) and holder concentration above 80% (custodian omnibus vaults) give Caution with an explanation instead of Fail, and the tokenized-asset context is preserved even if RPC mint read fails.
- Tokens under 1 hour old get Insufficient data; Market holds still needs 24 hours.
- A measured Caution beats Insufficient data (4 Dec): the overnight cohort showed new tokens with 7 to 15% exit losses labelled Insufficient data because holder or size data was missing, which hid a real warning. Such results are now Caution with low confidence.
- Deep markets and round trips (4 Dec): BONK showed Caution because 2 to 3 single-pool wallets produced 11.3% of sampled volume. When sampled pools hold at least $250K and a 3x round trip loses 1% or less, a round-trip share in the caution band (10 to 30%) now passes and the reason says so; above 30% it still fails. Wash trading misleads when it hides thin liquidity, and the exit test shows the liquidity is real. BONK: $801K reserves, 0.3% at 3x.
- Honeypot (3 Dec): when token info returns `is_honeypot: true`, the exit test fails with source CoinGecko token info, even if Jupiter quoted a clean round trip (a quote does not prove a sell will go through) or returned no quote. It lives in the exit test, not authorities, because both answer "can you sell it"; no new signal id. `false`, `"unknown"` and missing change nothing. All 6 recorded tokens return `"unknown"`, so this path is tested on synthetic snapshots only.
- Launch bundle (3 Dec): new signal `launch_bundle`, context only until the benchmark validates it. For pools under 72h old, it takes buys of at least $1 in the first 30 minutes after the earliest pool's creation, groups them by second, and counts a cluster when 3 or more distinct wallets buy within 10% of each other's size in that second. Value: clustered share of that early buy volume; band pass <= 10%, fail > 30%. Insufficient when the earliest pool is older than 72h, the earliest sampled trade is more than 5 minutes after pool creation (CoinGecko returns only recent trades, so launch buys are often missing), or fewer than 5 early buys were sampled. Context-only signals are excluded from the verdict and confidence, so an Insufficient bundle signal never moves a verdict.
- Developer holding (3 Dec): `developer_holding_percentage` is appended to the holder concentration reason as context; thresholds unchanged until there is outcome data.
- Jupiter fee: Swap API v2 `/build` with `platformFeeBps: 30` and a `feeAccount` (no Jupiter cut). `/order` and the Plugin only allow referral fees of 50 to 255 bps. Fallback: `/order` at 50 bps or a deep link. Use a free Jupiter key (keyless limits are about 5 to 20 requests per minute).

Exit test (the headline number): buy quote for size X, then sell quote for the buy `outAmount`, at 0.5x, 1x and 3x. Same fee settings on both legs, platform fee excluded and shown separately. Timestamped, re-quoted before any swap, labelled "quote, not a guarantee". It shows what a bad market costs in dollars; the detection signals explain why.

Every result shows "Powered by CoinGecko" with a link to https://www.coingecko.com/en/api and a not-financial-advice line.

## 3. Scope and current status (4 Dec 2026)

Shipped and live:
1. `packages/core`: deterministic 11-signal scoring, safe exit size, Insider panel parsing, fixture and adversarial tests.
2. `packages/data`: CoinGecko onchain + `/rwas/list`, Jupiter round-trip quotes, Solana RPC clients, fixture record and replay.
3. `apps/worker`: Hono API (`/check`, `/quote`, `/portfolio`, `/board`, `/history`, `/stats`, `/swap/build` (buy and Token -> USDC sell), `/actions/check` + `/actions.json` (Blink), `/x402/check`, `/benchmark`, `/telegram/webhook`, `/mcp`, `/health`), D1 log, 3 crons (hourly labelling, 30-min cohort, 15-min watch alerts and exit tracking).
4. `apps/web` (Vercel at `https://usecheckify.vercel.app`): Check page with animated hero receipt and trade-size slider, Compare, Live Board, Portfolio exit check, Benchmark, How it works, Safety and fees, X share card with Open as Blink link, non-custodial Jupiter buy, and Sell to USDC on portfolio rows when the connected wallet is the checked wallet.
5. `apps/extension` (v0.4.2): Chrome extension for pump.fun and DexScreener Solana pages with delayed prefetch and on-page exit panel. `.github/workflows/extension-release.yml` publishes a zip to GitHub Releases on tag `extension-v<version>`.
6. Telegram bot (`@Checkify_SOL_Bot`): `/check`, `/watch`, `/unwatch`, `/list`, exit-cost deterioration alerts.
7. MCP (`check_token`) and x402 (`0.01 USDC` on Solana mainnet via PayAI).

Remaining work before 15 Dec (see `docs/winning-plan.md` for full detail):
1. Code for P0 and P1 is done (RPC retry/fallback and cache guard, RWA rules and board sampling, board ranking, benchmark labels, wallet PnL, megafilter, Token -> USDC sells, Blink, extension release workflow). Left: deploy, set a keyed RPC secret, push tag `extension-v0.4.2`, and record one real mainnet swap tx and one x402 tx on Solscan.
2. Watch live `/benchmark` fill with D1 labels after the 24-hour windows pass.
3. P2 launch: daily X traction posts, real trader usage on counters, fresh-clone README verification, <3 min demo video, Superteam Earn submission.

Business: flat 30 bps platform fee on swaps through Checkify, the same for every verdict. Checks are free. Paid agent checks cost 0.01 USDC over x402. Non-custodial. North-star: weekly swaps executed after a check. CoinGecko terms email sent 3 Dec; pending reply.

## 4. Architecture and data flow

```
web (Pages) ---- GET /check?mint&size ---->  Worker (Hono)
Telegram ------- webhook ----------------->   |  fetchSnapshot()  -> CoinGecko onchain (pro-api)
MCP client ----- POST /mcp --------------->   |                   -> Jupiter quote x6 (3 sizes x 2 legs)
                                              |                   -> Solana RPC getAccountInfo (mint)
                                              |  score(snapshot)  (packages/core, pure)
                                              |  log CheckResult + snapshot hash -> D1
Cron (hourly) -> forward-test: re-price checks older than 24h via CoinGecko OHLCV -> outcome labels in D1
Cron (daily)  -> megafilter scan -> score -> "market fails" list (stretch)
```

Caching: snapshots cached per (mint) for 60s in D1, well inside the 24h refresh limit in CoinGecko terms. Budget: about 7 to 9 CoinGecko calls per uncached check, about 60k checks per month on 500k credits.

## 5. Stack and reasons

| Choice | Reason |
|---|---|
| TypeScript everywhere, pnpm workspaces | One scoring library shared by web, Worker, MCP and tests. |
| Plain `fetch` clients, no CoinGecko SDK | One seam for fixture record/replay; onchain endpoint coverage in the SDK is unverified. |
| Vitest | Fast, native TS, runs core tests without a Worker runtime. |
| Cloudflare Workers + Hono + D1 + Cron Triggers | One deploy for API, MCP, webhook and jobs; free tier; key stays server side. |
| MCP via Cloudflare `createMcpHandler` (stateless) | No Durable Objects needed. |
| grammY (stretch) | Works with webhooks; verify on Workers in spike. |
| Vite + React on Cloudflare Pages | No SSR needed; static and cheap. |
| Solana wallet adapter + Jupiter swap (Plugin embed or Swap API, decided in spike) | Non-custodial buy with platform fee. |
| Hand-written SVG for the wallet chart | One chart does not justify a chart library. |

## 6. Fixed interfaces (written first, in `packages/core/src/types.ts`)

```ts
export type SignalId =
  | "volume_concentration" | "round_trip_wallets" | "size_uniformity" | "turnover"
  | "pool_divergence" | "holder_concentration" | "authorities" | "liquidity_age"
  | "sample_sufficiency" | "exit_test" | "launch_bundle";
export type Status = "pass" | "caution" | "fail" | "insufficient";
export type Verdict = "holds" | "caution" | "fails" | "insufficient";
export type Source = "coingecko" | "jupiter" | "solana_rpc";

export interface TokenInfo {
  mint: string; symbol: string; name: string; decimals: number;
  createdAt: string | null; mintAuthority: string | null | "unknown";
  freezeAuthority: string | null | "unknown"; isToken2022: boolean;
  extensions: string[]; gtScore: number | null;
  top10HolderPct: number | null; holderCount: number | null;
}
export interface Pool {
  address: string; dex: string; priceUsd: number; reserveUsd: number;
  volume24hUsd: number; createdAt: string | null;
}
export interface Trade {
  pool: string; wallet: string; kind: "buy" | "sell"; volumeUsd: number;
  blockTime: string; anomalous: boolean;
}
export interface TraderStat { wallet: string; buyUsd: number; sellUsd: number; }
export interface Holder { address: string; pct: number; isPool: boolean; }
export interface RoundTrip {
  multiplier: 0.5 | 1 | 3; inUsd: number; outUsd: number; lossPct: number;
  buyRoute: string[]; sellRoute: string[]; quotedAt: string;
}
export interface MarketSnapshot {
  mint: string; fetchedAt: string; token: TokenInfo | null; pools: Pool[];
  trades: Trade[] | null; topTraders: TraderStat[] | null;
  topHolders: Holder[] | null; roundTrips: RoundTrip[] | null;
}
export interface Signal {
  id: SignalId; status: Status; value: number | null; threshold: string;
  reason: string; source: Source; endpoint: string;
}
export interface CheckResult {
  mint: string; sizeUsd: number; verdict: Verdict;
  confidence: "low" | "medium" | "high"; roundTrips: RoundTrip[] | null;
  signals: Signal[]; sample: { trades: number; spanMinutes: number; wallets: number };
  asOf: string; engineVersion: string;
}
export interface Policy { /* thresholds from section 2, versioned */ version: string; }

export declare function score(s: MarketSnapshot, sizeUsd: number, p?: Policy): CheckResult;
// packages/data
export declare function fetchSnapshot(mint: string, sizeUsd: number, deps: DataDeps): Promise<MarketSnapshot>;
export interface DataDeps { cgKey: string; jupKey?: string; rpcUrl: string; mode: "live" | "record" | "replay"; fixtureDir?: string; }
```

Changing these needs a lead review; agents code against them, not each other.

## 7. Parallel agents

| Agent | Owns | Depends on | Done means |
|---|---|---|---|
| A0 spikes (day 1) | `docs/spikes.md` | nothing | Answers every item in section 10 with real responses saved |
| A1 data | `packages/data` | types | `fetchSnapshot` live/record/replay works for 5 real mints |
| A2 core | `packages/core` | types | All signals implemented, unit tests per threshold edge |
| A3 benchmark | `packages/bench` | A1 replay, A2 | Labelled set, train/held-out eval, report JSON with 95% intervals |
| A4 worker | `apps/worker` | A1, A2 | `/check`, D1 log, forward-test cron, `/mcp` deployed |
| A5 web | `apps/web` | types (mock CheckResult) | Check page, benchmark page, swap flow against deployed API |
| A6 bot (stretch) | `apps/worker/src/telegram` | A4 | Paste mint, get verdict card and buy link |

Lead (me) writes types first, reviews every merge, owns thresholds, README and the demo script.

## 8. Schedule (builder is on Project A until 8 Dec; agents run in parallel)

| Date | Work | Done means |
|---|---|---|
| 3 Dec | Repo, tooling, types; A0 spikes start | `pnpm test` runs; spikes in progress |
| 4 Dec | A1 data, A2 core; spikes done | Snapshot replay for 5 mints; core passes unit tests |
| 5 Dec | A4 worker deployed with `/check` and check logging | Live check from a URL; forward-test logging starts |
| 6 Dec | A3 candidate set and outcome labels; A5 web skeleton on mocks | 40+ candidate mints recorded |
| 7 to 8 Dec | Agents continue; builder submits Project A | No Project B review needed from builder |
| 9 Dec | Web wired to API; exit test UI; first X post | End-to-end check in the browser |
| 10 Dec | Jupiter swap with fee (time-boxed) | Real mainnet buy from the web app, or fallback link |
| 11 Dec | MCP tool; volume wallet chart; sources panel | Agent transcript refusing a bad token |
| 12 Dec | Thresholds frozen on train half; held-out eval; benchmark page | Published numbers with intervals |
| 13 Dec | Stretch: Telegram, scan list; polish | Nothing new after tonight |
| 14 Dec | README, demo video, final forward-test numbers | Checklist in section 12 complete |
| 15 Dec | Submit by 12:00 UTC; X post | Submission confirmed on Superteam Earn |

## 9. Test plan

- Unit: each signal at, below and above every threshold; verdict is the minimum; missing input never yields `holds`.
- Adversarial scenarios (synthetic snapshots): wash ring of 5 wallets, round-trip farm across 40 wallets, uniform-size bot, spoofed pool price, thin pool behind high volume, Token-2022 transfer fee, freeze authority active, 30 trades only, brand-new pool, one healthy pool plus one manipulated pool.
- Hard rule: no adversarial scenario may produce `holds`. CI fails otherwise.
- Benchmark: outcome labels (24h max drawdown > 50% or realized round-trip loss > 15% means bad). Train/held-out split by mint; report false-holds count and 95% upper bound, plus share of Caution and Insufficient verdicts.
- Forward test: every live check re-priced at 24h; results shown on the benchmark page.
- Manual demo script run on 14 Dec against live data and replay mode.

## 10. Day-1 spikes (A0)

1. CoinGecko indexing lag for new pump.fun, PumpSwap, Meteora, Raydium pools.
2. `top_traders` response shape, window and Analyst access; pool trades pagination and `trading_period`.
3. Token info fields for mint/freeze authority and holder distribution on Solana.
4. Jupiter: current quote API and key requirement, platform fee path and Jupiter's cut, Plugin embed vs Swap API, Token-2022 and bonding-curve routability.
5. grammY and `createMcpHandler` on Workers.
6. CoinGecko credit cost per onchain call.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Wrong "Market holds" | Strict gating, adversarial CI rule, held-out benchmark, wording never says safe |
| Data lag on new tokens | Measure in spike; if large, require age >= 1h and say so on screen |
| CoinGecko terms | App-only output, attribution everywhere, email sent 3 Dec, MCP returns verdicts only |
| Jupiter fee or routing problems | One-day time box, deep link fallback |
| Overfit benchmark | Thresholds frozen before held-out eval, intervals reported, forward test |
| Builder time split with Project A | Agents own modules against fixed types; no builder review needed 7 to 8 Dec |
| API key leak | Key only in Worker secrets; `.env` gitignored; `.env.example` committed |
| Workers free CPU limit | Scoring is light; OG images are stretch; $5 plan if needed |
| Analyst key expires 31 Dec | Note in README; replay mode keeps the demo and tests working without a key |

## 12. Demo (under 3 min) and submission checklist

Full shot list and voiceover live in `docs/demo-script.md` (updated 4 Dec for the Consumer Apps track). Summary flow:
1. 0:00 Live Chrome extension on pump.fun or DexScreener showing `Check exit | Fails` and "$500 in, $X back" immediately.
2. 0:25 Full check on the web: exit receipt, 0.5x/1x/3x ruler, safe exit size, wash-trade wallet chart, Insider panel, CoinGecko sources.
3. 0:55 Portfolio exit check (paper value vs sell-now return) and a tokenized stock (xStock) via `/rwas/list`.
4. 1:20 Clean token (`Market holds`, BONK) and non-custodial swap with the 30 bps fee line.
5. 1:45 Telegram bot `/watch` alert and Live Board with trade-size slider.
6. 2:05 Forward-test Benchmark (labelled 24h outcomes) and agent call via MCP / x402.
7. 2:30 Close on README CoinGecko and Solana sections and live URL.

Checklist:
- [ ] Public GitHub repo; judge can run from README (replay mode works without a key)
- [x] `.env.example` at root and `apps/worker/.dev.vars.example`, no real keys committed
- [x] README sections "How Coingecko API is used" and "How Solana is used"
- [x] Attribution wherever data is shown
- [x] P0 live fixes coded and tested (RPC resilience, RWA scoring and board sampling, board noise ranking, labelled cohort 1 benchmark, portfolio wallet PnL and sample wallets)
- [ ] Real mainnet swap tx (30 bps fee) and x402 tx linked in README
- [ ] Demo video under 3 minutes, viewable by link
- [x] Live demo URL (`https://usecheckify.vercel.app`)
- [ ] Track: Consumer Apps (primary)
- [ ] X post tagging `@coingecko_api` and `@superteam`
- [ ] Submitted on Superteam Earn before 15 Dec 12:00 UTC
