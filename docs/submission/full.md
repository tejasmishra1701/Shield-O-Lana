## The problem
A 10x long is liquidated by a 10% move, and crypto moves 10% in a minute and comes back. The trader was right about the direction and still loses their whole margin to the wick. Their tools don't help: a stop-loss sells at the bottom of the wick, spare margin sits idle, and the exchange's insurance fund protects the exchange, not the trader.

## What Stave does
A **shield** pays out if price touches a level before a deadline. Stave reads your position, puts the strike just inside your liquidation price, and quotes the premium before you sign. If price touches the strike, you are paid. If it never does, the shield expires.

> SOL at 150, 10x long, 100 USDC margin, liquidation 136.05. Shield at 136.50. One day of 100 USDC cover costs about 2.60 USDC. A wick to 136 pays back 100.

**Three things make it a product a venue can ship:**
1. **Cover paid as margin, at the touch.** Delegate the payout once. At the touch the keeper calls `auto_claim` and the cover lands in your margin account before expiry, with nothing to sign. More collateral moves the liquidation price away, so the position can survive the wick.
2. **Inside the order ticket.** One checkbox adds the shield, and one signature places the order, buys the cover and sets up the margin payout. The ticket can be embedded at `/embed/ticket`.
3. **A vault for the selling side.** Deposit into a daily series. The program spreads it over that day's pools and allows it nowhere else. When the pools resolve, depositors withdraw pro rata: premiums in, any cover paid out.

Also: SOL, BTC and ETH ladders (Day and Week), live Phoenix positions (read-only, mainnet), manual positions for any venue, instant claim at the touch, selling cover back early, a "prove a touch" button, a 7-day replay, browser alerts, and an installable app.

## How it works
- **Barrier markets.** Each shield is YES shares in "SOL touches K before T". 1 YES pays 1 USDC. Unlike a put, it pays on the path, so it pays on the wick.
- **Priced by the PREDICT pm-AMM.** Every strike is a pm-AMM pool. The premium is the pool price, shown beside a fair price (touch probability from last week's volatility), and a keeper rebalancer keeps the pools near fair.
- **Settled by Pyth, not by a person.** A touch is a verified Pyth price at or through the strike. Anyone can submit one, even after the fact, within a grace period. Our program is the markets' only authority and resolves them by CPI.
- **Paid at the touch.** The program pairs each YES with a NO, which is worthless once the market is touched, and `redeem_pair` pays 1 USDC immediately.

## Why the pm-AMM
Every market has a fixed expiry, and the pm-AMM tapers liquidity toward it. A trader needs a firm price the moment a strike exists: an order book needs a market maker on every strike, and a parimutuel pool has no price until it closes. Outcome tokens are SPL tokens, so shields can be sold, paired, redeemed and delegated. The program creates every market, resolves it by CPI, and the vault provides and unwinds liquidity through PDA-signed CPIs.

## Why Solana
Premiums of cents to a few dollars need sub-cent fees. Pyth's pull oracle makes the touch permissionless. Phoenix positions are readable on-chain, and the pm-AMM lives here.

## Built with
Anchor program (44 invariant tests on LiteSVM), a Node keeper on Render, Next.js on Vercel, a TypeScript SDK (71 tests). Helius RPC for devnet and mainnet. Open source used: PREDICT pm-AMM (MIT), Phoenix Rise SDK, Pyth SDKs. Everything was built during the hackathon.

## Limits
Devnet play money only; a real-money launch needs legal review. It covers price moves only: no payout for funding, added size or cross-margin losses, and the app says so under every quote. On the Venue page the perp order is simulated; the shield, delegation and top-up are real.

**App:** https://staveshield.vercel.app · **Program:** `8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ` (devnet) · **Code:** https://github.com/tejasmishra1701/Shield-O-Lana
