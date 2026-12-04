# Checkify browser extension

Adds a **Check exit** button to pump.fun coin pages and DexScreener Solana pages. It opens Checkify with that token's mint filled in, so you can see the round-trip cost before you buy. Click the toolbar icon to see the token on the current page or paste any Solana mint.

pump.fun and DexScreener also list tokens from other chains (Base, Starknet and more). On those pages the button reads "Solana tokens only", because Checkify quotes exits through Jupiter on Solana.

It reads only the page URL. On DexScreener it asks the public DexScreener API which token a pair belongs to. It does not read your wallet, page content or browsing history, and it sends nothing to Checkify until you click.

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on Developer mode.
3. Click **Load unpacked** and pick this `apps/extension` folder. After an update, click the reload arrow on the extension card.
4. Refresh any pump.fun or DexScreener tab that was already open. The button sits in the bottom right corner.
