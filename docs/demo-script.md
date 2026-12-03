# Checkify demo script

Target length 2:40. Hard limit 3:00. Record at 1080p, one screen, browser at 125% zoom so the exit-test numbers read on a phone.

Live app: https://checkify-web.checkify-worker.workers.dev
API: https://checkify.checkify-worker.workers.dev

## Before recording

- Run a check on every token you plan to show, 5 minutes before recording. Results are cached for 60 seconds, so check again right before each take or you will show a stale timestamp.
- Pick the tokens on the day. Open `https://checkify.checkify-worker.workers.dev/benchmark` and the check page, then choose:
  - A "Market holds" token: BONK, mint `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`. Confirm it returns Market holds at $500 on the day. If it returns Caution, use whichever blue chip does, and change the voiceover word "holds" only if the verdict changes.
  - A "Market fails" or "Caution" token with a visible round-trip wallet share or a large exit loss. Take it from the latest cohort in `bench/REPORT.md` or from a pump.fun token about a day old. Confirm the exit-test loss is visibly above 5%.
- Have a funded Phantom or Backpack wallet on mainnet with a few dollars of SOL for the buy flow (the swap spends SOL, plus a little for network fees). Use a small amount and show only the signing screen.
- Terminal ready with the MCP curl command below, and an agent client (Claude Code) with the `checkify` MCP server added.
- Clear the browser history bar and close other tabs.

## Shot list and voiceover

### 0:00 to 0:15 Problem (on screen: the check page, empty input)

Voiceover:
"Long-tail Solana tokens often look tradable when they are not. Volume is washed by a few wallets and liquidity is thin. Checkify tells you what it costs to get out before you buy, and whether the market is real."

Action: show the landing page and the "Powered by CoinGecko" footer line.

### 0:15 to 0:50 A token that holds: BONK

Action: paste the BONK mint, size 500, press Check.

Voiceover:
"This is BONK at a five hundred dollar size. The verdict is Market holds. The headline number is the exit test. Checkify asks Jupiter to buy five hundred dollars of the token and then sell it straight back, at half size, full size and three times size. Here a full round trip loses under a dollar or two."

Action: zoom on the exit-test ruler at 0.5x, 1x, 3x. Point at the dollars out.

Voiceover:
"Holds does not mean safe. It means every signal passed at this size, right now."

### 0:50 to 1:25 A token that fails or needs caution

Action: paste the second token. Show the verdict, then the exit-test ruler.

Voiceover:
"Now a token from yesterday's launches. The verdict is Market fails. Put in five hundred dollars and you get back this much."

Action: zoom on the dollar loss at 1x.

Action: scroll to the signals list. Open the wallet chart.

Voiceover:
"The exit test shows the cost. The signals show why. This chart is the wallets in the latest trade sample. These wallets buy and sell the same pool and end flat. That is the round-trip wallet share."

### 1:25 to 1:55 Signals and sources

Action: open two or three signal rows. Show the threshold, the reason and the source label on each.

Voiceover:
"Every signal shows its threshold, the reason in plain words, and where the data came from. Pool trades, pools and holders come from CoinGecko's onchain API. Mint and freeze authority and Token-2022 extensions come from the Solana mint account. The exit test comes from Jupiter quotes. The verdict is the worst signal. One failing signal fails the market."

Action: scroll to the CoinGecko attribution and the not-financial-advice line.

### 1:55 to 2:15 Buy flow

Action: go back to the BONK result and press the buy button. Connect the wallet. Show the quote with the 30 bps fee line. Stop at the wallet signing prompt and cancel, or sign a small amount.

Voiceover:
"If you still want in, you swap from the same page. Checkify is non-custodial. The transaction is signed in your own wallet. The platform fee is 30 basis points, the same for every verdict, so the fee never pushes the verdict one way. Jupiter re-quotes before you sign."

For a failed market, show the extra confirmation step before the buy button appears.

### 2:15 to 2:30 Benchmark

Action: open the Benchmark page.

Voiceover:
"Checkify scores itself. Every check is logged. After 24 hours, the same token is re-priced and labelled. Thresholds were set on the train half. The held-out half reports false holds with a ninety-five percent upper bound. The first labels arrive on the fourth of December, so the page says so and shows no invented numbers."

Action: show the page as it stands that day. If labels exist, read the false-hold count and the bound exactly as displayed.

### 2:30 to 2:50 Agent calls the tool over MCP

Action: in the agent client, ask: "Check these two mints before buying, and refuse any that fail." Show the tool call to `check_token`, then the agent's answer.

Fallback if the agent is slow: run the curl from the README and show the JSON verdict and signals.

Voiceover:
"Agents get the same check. The check_token tool is a stateless MCP endpoint. The agent calls it with a mint and a size, gets the verdict and reasons, and declines the token that fails."

### 2:50 to 2:58 Close

Action: show the README "How Coingecko API is used" and "How Solana is used" headings, then the live URL.

Voiceover:
"Checkify. Free checks, an exit test in dollars, a verdict that explains itself. Powered by CoinGecko. Live at the link below."

## Timing table

| Time | Segment | Visual |
|---|---|---|
| 0:00 | Problem | check page |
| 0:15 | Holds (BONK) | verdict, exit-test ruler |
| 0:50 | Fails or caution | verdict, exit loss, wallet chart |
| 1:25 | Signals and sources | signal rows, attribution |
| 1:55 | Buy flow | wallet, fee line |
| 2:15 | Benchmark | benchmark page |
| 2:30 | MCP | agent calls `check_token` |
| 2:50 | Close | README headings, URL |

Total about 2:58 if every segment runs full. Trim the signals segment first to land near 2:40.

## MCP command for the shot

```bash
curl -s https://checkify.checkify-worker.workers.dev/mcp \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"check_token","arguments":{"mint":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","sizeUsd":500}}}'
```

## Recording tips for a solo builder

- Write the voiceover first, read it aloud with a timer, and cut until it runs 2:30 to 2:40. Recording the screen is easier than fixing a script that runs long.
- Record audio separately from the screen, in a quiet room, with a phone voice-memo app held a hand-width from your mouth. Lay the audio over the screen capture in the editor. This avoids retakes of the screen when you stumble on a word.
- Record each segment as its own clip. Redo only the segment that went wrong.
- Pre-load every page in its own browser tab and switch with Ctrl+Tab. Waiting for a live check on camera costs 10 to 20 seconds. Cut waits in the edit, but do not hide the timestamp.
- Make the cursor large and move it slowly. Zoom in on the exit-test numbers and the signal reasons. Those are the frames the judges will pause on.
- Use a throwaway wallet with a few dollars for the buy flow. Never show a seed phrase screen, and blur the wallet address if it is your main one.
- Do not read the terminal output aloud. Show it for two seconds and summarize.
- Keep the music off or very low. The explanation matters more.
- Export at 1080p, check the length is under 3:00 on the exported file, upload as unlisted, and test the link in a private window before submitting.
- Add captions. Many judges watch muted.
