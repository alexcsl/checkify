# Checkify demo script

Track: Consumer Apps (CoinGecko API x Superteam Earn "Long Tail").
Target length: 2:40. Hard limit: 3:00. Record at 1080p, one screen, browser at 125% zoom so the dollar receipts read on a phone.

Live app: https://usecheckify.vercel.app
API: https://checkify.checkify-worker.workers.dev
Telegram bot: https://t.me/Checkify_SOL_Bot

## Before recording

- Load `apps/extension` (v0.4.1) in Chrome and verify it shows the prefetched verdict badge on a live pump.fun or DexScreener Solana page.
- Pick your live tokens 5 minutes before recording (re-check right before take so timestamps are fresh):
  - **Failing token:** pick a live `Market fails` token from `https://usecheckify.vercel.app/#/board` with a clear exit loss (15% to 50%) or visible wash-trade round-trip wallets, and open its DexScreener or pump.fun tab first.
  - **Clean token:** BONK (`DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`) at `$500` (confirm `Market holds`).
  - **Tokenized stock (RWA):** SpaceX xStock (`Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8`) or another sampled xStock from the board's Tokenized stocks filter.
  - **Portfolio wallet:** a real Solana wallet holding multiple SPL tokens (or connect a small demo wallet).
- Have a funded throwaway Phantom or Backpack wallet with a few dollars of SOL for the swap signing screen.
- Open `@Checkify_SOL_Bot` in Telegram with one completed `/check` and `/watch`.
- Keep one terminal tab ready for the MCP / x402 shot.

## Shot list and voiceover

### 0:00 to 0:25 Hook: the exit trap right on DexScreener or pump.fun

Action: start on a live DexScreener or pump.fun page for the failing token. The chart looks active. Point at Checkify's floating button in the bottom right: it already reads **Check exit | Fails**. Click it to open the on-page panel showing `$500 in -> $X back`.

Voiceover:
"Charts show what the last trade paid. They do not show what happens when you try to leave. Checkify sits right on pump.fun and DexScreener. Before you click buy, it quotes buying and selling straight back at your size: put in five hundred dollars, get back this much."

### 0:25 to 0:55 Full check: why the market fails

Action: click **Open full check** to land on `usecheckify.vercel.app`. Show the Exit Receipt, the 0.5x / 1x / 3x exit ruler and safe exit size, then scroll to the wash-trading wallet chart, Insiders panel, and signal rows with CoinGecko source labels.

Voiceover:
"The receipt shows the dollar cost. CoinGecko onchain data explains why. Checkify scores eleven signals across pools, recent trades, top holders, and the Solana mint account. Here, single-pool wallets trading back and forth produced this share of volume. Every signal shows its threshold, plain-English reason, and CoinGecko endpoint."

### 0:55 to 1:20 Portfolio exit check and tokenized stocks (xStocks)

Action: click **Portfolio** in the nav, load the sample/connected wallet, and show `"Your tokens show $X. Selling everything now returns $Y"` with flagged rows. With a connected demo wallet, press **Sell to USDC** on one row to show the quote (do not sign unless you mean to). Then click **Board** and press the **Tokenized stocks and assets** filter (or open `SPCXx`), showing the `/rwas/list` issuer-control note.

Voiceover:
"Already holding tokens? Connect a wallet or paste any address. Portfolio compares CoinGecko paper prices against live Jupiter sell-back quotes so you see which holdings you can actually exit, and sell one to USDC from your own wallet in one click. And for tokenized stocks like xStocks, Checkify reads CoinGecko's RWA list so regulated issuer controls show as Caution with an explanation instead of a false rug fail."

### 1:20 to 1:45 Clean token, size slider, and non-custodial buy

Action: open the homepage trade-size slider for 3 seconds (drag from `$250` to `$1,500` past the 5% line), then open **BONK** (`Market holds`), click **Review buy**, show the flat 30 bps fee line, and stop at the wallet signing prompt.

Voiceover:
"Size matters too: the same token can lose under five percent at two hundred fifty dollars and blow past fifteen percent at fifteen hundred. When a market holds, like BONK here, you can swap right from the page. Checkify is non-custodial, signs in your wallet, and charges a flat thirty basis points regardless of verdict."

### 1:45 to 2:05 Telegram exit alerts

Action: switch to Telegram (`@Checkify_SOL_Bot`). Show pasting a mint, the verdict card with safe exit size, and tapping **Watch exit cost**.

Voiceover:
"After you buy, the Telegram bot watches your exit. Every fifteen minutes a worker re-quotes watched tokens and messages you if the exit cost jumps five points, crosses fifteen percent, or loses its sell route."

### 2:05 to 2:30 Forward-test benchmark and agent access (MCP + x402)

Action: open the **Benchmark** page. If live D1 labels have landed, show the held-out matrix and false-hold count; otherwise show `bench/REPORT.md` cohort 1 (63 of 80 labelled, held-out `fails` 8 of 17 bad vs `caution` 3 of 14 bad). Then flash the terminal showing a `check_token` MCP call (or `GET /x402/check` returning the `402` Solana USDC payment requirement).

Voiceover:
"Checkify scores itself. Every check is logged and re-priced twenty-four hours later on a held-out split to measure false holds, not vibes. AI agents get the same verdict over a stateless MCP endpoint, or pay one cent in USDC on Solana over x402."

### 2:30 to 2:45 Close

Action: show the README "How Coingecko API is used" and "How Solana is used" headings, then end on `https://usecheckify.vercel.app` with the "Powered by CoinGecko" footer visible.

Voiceover:
"Checkify. Know what it costs to get out before you buy. Web app, Chrome extension, Telegram bot, Solana Blink, and MCP. Powered by CoinGecko. Try it live at the link below."

## Timing table

| Time | Segment | Visual |
|---|---|---|
| 0:00 | Hook: failing token | Chrome extension live on DexScreener or pump.fun |
| 0:25 | Full check & signals | Exit receipt, wallet chart, Insider panel, CoinGecko sources |
| 0:55 | Portfolio + RWAs | Wallet exit gap + Tokenized stocks board/check |
| 1:20 | Slider + clean buy | Hero size slider, BONK `Market holds`, 30 bps swap prompt |
| 1:45 | Telegram alerts | `@Checkify_SOL_Bot` check + Watch exit cost |
| 2:05 | Benchmark + MCP/x402 | Labelled benchmark table + MCP / x402 terminal flash |
| 2:30 | Close | README sections + `usecheckify.vercel.app` |

Total target: 2:45. Trim the Telegram or slider beat first if you run over 2:50.

## MCP and x402 commands for the shot

```bash
curl -s https://checkify.checkify-worker.workers.dev/mcp \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"check_token","arguments":{"mint":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","sizeUsd":500}}}'

curl -i "https://checkify.checkify-worker.workers.dev/x402/check?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&size=500"
```

## Recording tips for a solo builder

- Read the voiceover aloud with a stopwatch first; cut until it finishes in 2:35 to 2:45.
- Record audio separately with a quiet voice memo and lay it over clean screen clips.
- Pre-load each tab (DexScreener with extension, full check, Portfolio, Board, BONK, Benchmark) and cut network waits without hiding timestamps.
- Add burned-in captions. Judges frequently watch on mute.
- Never display a seed phrase or private key, and blur personal wallet addresses if needed.
