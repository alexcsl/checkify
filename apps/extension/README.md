# Checkify browser extension

Adds a **Check exit** button to pump.fun coin pages and DexScreener Solana pages. The $500 check runs once a page has been open for about a second, so the button already shows the verdict (Holds, Caution or Fails) and the panel opens without waiting. Clicking it opens the exit analysis right on the page: the verdict, what you get back at $100, $500, $1,000 or $5,000, the round trip at 0.5x, 1x and 3x, the safe exit size and any flagged signals. The toolbar icon shows the same analysis for the current page, or for any Solana mint you paste. **Open full check** goes to the website for the history chart, holders and the buy button.

pump.fun and DexScreener also list tokens from other chains (Base, Starknet and more). On those pages the button reads "Solana tokens only", because Checkify quotes exits through Jupiter on Solana.

It reads only the page URL. On DexScreener it asks the public DexScreener API which token a pair belongs to. When you open the panel, its background worker sends the mint and trade size to the Checkify API, and nothing else. It does not read your wallet, page content or browsing history.

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Turn on Developer mode.
3. Click **Load unpacked** and pick this `apps/extension` folder. After an update, click the reload arrow on the extension card.
4. Refresh any pump.fun or DexScreener tab that was already open. The button sits in the bottom right corner.
