# Demo video: 3 minutes

Recorded on https://staveshield.vercel.app with the guest wallet. About 430 spoken words; read at a calm pace, it lands near 2:50.

**Before you record**
- Fund the guest wallet from the faucet. Open a 10-minute demo market a little below spot from the Markets page, or let the keeper's ladder supply one, so the touch happens on camera.
- Keep three tabs ready: the Venue page, My Shields and the Solana explorer.
- Screen at 1440 wide, dark theme, browser zoom 100%.

| Time | On screen | Say |
|---|---|---|
| 0:00–0:20 | Landing page, the 7-day replay chart | "A 10x long dies to a 10% move. In crypto, that move can last a minute and come back. You were right about the direction and you still lost your whole margin. Stave fixes the minute." |
| 0:20–0:45 | Positions: a demo SOL long, then the Shield sheet | "Stave reads your position, here a live Phoenix view or one you enter by hand, and puts a shield a hair inside your liquidation price. The premium is the market's odds of a touch: about two and a half percent for a day. You see it, and the fair price next to it, before you sign." |
| 0:45–1:20 | Venue page: order ticket, tick "Add a shield", place the order, one wallet signature | "Better still, inside the exchange. This order ticket has one extra checkbox. One signature opens the position, buys the cover, and delegates the payout to a margin account. The perp order is simulated here; the shield and the delegation are real devnet transactions." |
| 1:20–1:55 | Price crosses the strike. Row turns "Touched, topping up", then "Margin topped up"; margin rises and the liquidation price moves away. Click the tx into the explorer | "Price touches. The keeper posts the signed Pyth price, the program checks it, and auto_claim pays the cover straight into margin, before expiry, with nothing for me to sign. More collateral means the liquidation moves away. The wick is now the moment you get paid." |
| 1:55–2:15 | My Shields: Prove a touch; Markets ladder | "Nobody decides the outcome. Any signed Pyth price at the strike resolves it, and anyone can submit one, even after the fact. Our program is the only authority over these pm-AMM markets." |
| 2:15–2:40 | Earn: Vault panel, deposit into today's series | "Someone has to sell this cover. The vault lets anyone do it: deposit into a daily series, the program spreads it over that day's pools and nowhere else, and you get your share back at settlement, premiums in or cover out." |
| 2:40–3:00 | Stats page, then the logo | "Barrier markets priced by the PREDICT pm-AMM, settled by Pyth, on Solana, where a two-dollar premium makes sense. Stave: stave off the wick." |

**If the touch doesn't come on time:** cut to a shield already marked "Margin topped up" and show its auto_claim transaction in the explorer. Say "here is one that touched earlier" rather than pretending it is live.
