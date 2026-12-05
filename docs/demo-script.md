# Checkify demo script

Track: Consumer Apps (CoinGecko API x Superteam Earn "Long Tail").
Target length: 2:30. Hard limit: 3:00. Record at 1080p, one screen, browser at 125% zoom so the dollar receipts read on a phone.

One promise, shown five ways: see what you get back before you buy.

Live app: https://usecheckify.vercel.app
API: https://checkify.checkify-worker.workers.dev
Telegram bot: https://t.me/Checkify_SOL_Bot

## Before recording

- Load `apps/extension` (v0.4.2) in Chrome and confirm the verdict badge appears on a live pump.fun or DexScreener Solana page.
- Pick live tokens 5 minutes before recording, and re-check right before each take so the "Checked" times are fresh:
  - **Trap token:** a token that looks healthy (trending, real volume, small exit loss) but fails on wash trading, turnover or holders. Use the board's Fails filter and pick one whose card reason is not "exit cost" and whose exit loss is under 15%. Avoid dead tokens with a 99% loss; nobody needs a tool to spot those. Open its DexScreener page first.
  - **Clean token:** a `Market holds` token from the board (BONK at $500 usually holds; confirm it).
  - **Portfolio wallet:** a wallet that holds at least one thin memecoin with a large flagged loss, or your own demo wallet.
- Have a funded throwaway Phantom or Backpack wallet with a few dollars of SOL.
- Do one real buy and one Sell to USDC through the app before recording, and keep both Solscan links open. Do one paid `/x402/check` call and keep that Solscan link too. Put all three links in the README.

## Shot list and voiceover

### 0:00 to 0:25 Hook: the trap on DexScreener

Action: start on the trap token's DexScreener page. The chart looks busy. The Checkify button in the corner already reads **Check exit | Fails**. Click it: the panel shows `$500 in, $X back` and the deciding reason, for example 61% of volume from wallets trading back and forth.

Voiceover:
"This chart looks alive. Before I buy, Checkify quotes buying five hundred dollars and selling straight back. I'd get this much back, and most of the volume is the same wallets trading with themselves."

### 0:25 to 0:55 The receipt and why

Action: click **Open full check**. Show the receipt (cents visible), the exit rows at $250, $500 and $1,500, then the deciding signal with its threshold and its CoinGecko source under Data sources. Then paste a pump.fun link into the input to show any link works.

Voiceover:
"The receipt is the whole idea: dollars in, dollars back, at my size and at three times my size. Below it, CoinGecko onchain trades, pools and holders explain the verdict, each with the rule it broke. I can paste a mint, a pump.fun or DexScreener link, or a ticker."

### 0:55 to 1:25 A market that holds, and a real buy

Action: open the clean token. Show `Market holds`, the safe exit size, the fee line ("Buying through Checkify adds a 0.3% fee"), press **Buy $500 via Jupiter**, and stop at the wallet prompt. Cut to the Solscan link of the real buy you made earlier.

Voiceover:
"When the market holds, I can buy from the same page. It's non-custodial, I sign in my own wallet, and the 0.3% fee is the same whatever the verdict says, so Checkify gains nothing from calling a token safe. Here is a real swap made this way on mainnet."

### 1:25 to 1:55 After you buy: portfolio exit and alerts

Action: open **Portfolio**, load the wallet, show "Your tokens are worth $X at market price. Selling everything now returns $Y." and the flagged row. Press **Sell to USDC** on one row and show the quote. Then two seconds of Telegram: a pasted DexScreener link returning the same receipt, and **Watch exit cost**.

Voiceover:
"Already holding? Portfolio shows what your bags are worth on paper and what selling right now returns, and sells one to USDC in a click. On Telegram, the bot watches the exit cost and messages me if it jumps."

### 1:55 to 2:20 Track record

Action: open **More, Track record**. Show the sample size and base rate line, the holds row, and the column that separates verdicts decided by exit cost from those decided by other signals.

Voiceover:
"Checkify keeps score in public. Every sampled token is re-priced twenty-four hours later on a held-out half. It shows how often tokens went bad overall, how often a Market holds went bad, and it separates exit-cost calls from the other signals so the numbers aren't circular."

### 2:20 to 2:30 Close

Action: end on the landing page with "Powered by CoinGecko" visible.

Voiceover:
"Checkify. See what you get back before you buy. Built on CoinGecko onchain data and Jupiter quotes, on Solana."

## Timing table

| Time | Segment | Visual |
|---|---|---|
| 0:00 | Hook | Extension on DexScreener, trap token |
| 0:25 | Receipt and why | Full check, exit rows, deciding signal, link paste |
| 0:55 | Holds and a real buy | Clean token, fee line, wallet prompt, Solscan |
| 1:25 | After you buy | Portfolio sell quote, Telegram watch |
| 1:55 | Track record | Track record page |
| 2:20 | Close | Landing page |

Trim the Telegram beat first if you run over 2:45. MCP, x402 and the Blink stay in the README; they are for agents and power users, not this video.

## Recording tips

- Read the voiceover aloud with a stopwatch first.
- Record audio separately and lay it over clean screen clips.
- Pre-load each tab and cut network waits without hiding timestamps.
- Add burned-in captions. Judges often watch on mute.
- Never show a seed phrase or private key, and blur personal wallet addresses.
