# Checkify browser extension

Adds one button, **Check exit**, to pump.fun coin pages and DexScreener Solana pages. It opens Checkify with that token's mint filled in, so you can see the round-trip cost before you buy.

It reads only the page URL. On DexScreener it asks the public DexScreener API which token a pair belongs to. It does not read your wallet, page content or browsing history, and it sends nothing to Checkify until you click the button.

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on Developer mode.
3. Click **Load unpacked** and pick this `apps/extension` folder.
4. Open a token on pump.fun or DexScreener. The button sits in the bottom right corner.
