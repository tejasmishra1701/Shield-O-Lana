# Stave

**Stave off the wick.** Liquidation protection for perp traders on Solana: a shield at your liquidation price pays your margin back, or tops it up, the moment price touches it.

- **App:** https://staveshield.vercel.app (devnet play money, guest wallet built in)
- **Keeper:** https://shield-keeper.onrender.com/health
- **Program:** [`8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ`](https://explorer.solana.com/address/8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ?cluster=devnet) on devnet
- **Explainer:** [docs/EXPLAINER-SCRIPT.md](docs/EXPLAINER-SCRIPT.md) · **Spec:** [docs/SPEC.md](docs/SPEC.md) · **Verified facts:** [docs/SPIKES.md](docs/SPIKES.md)

## The problem

A 10x long is liquidated by a 10% move, and crypto moves 10% in a minute and comes back. The trader was right about the direction, but they still lose their whole margin to the wick. Their tools are poor: a stop-loss sells at the bottom of the wick, lower leverage or spare margin ties up capital, and the exchange's insurance fund protects the exchange, not the trader.

## What Stave does

A **shield** is a payout if price touches a level before a deadline. Stave reads your position, places the strike a hair inside your liquidation price, and quotes the premium before you sign. If price touches the strike, you are paid; if it never does, the shield expires.

> SOL at 150, a 10x long with 100 USDC margin, liquidation at 136.05. The shield sits at 136.50. One day of 100 USDC cover costs about 2.60 USDC. A wick to 136 pays back 100.

Beyond refunds, Stave has three parts that make it a product a venue can ship:

1. **Cover paid as margin, at the touch.** Tick "Pay it into my margin account at the touch" and you delegate the shield's payout in advance. When price touches, the keeper calls `auto_claim` and the cover lands in your margin account before expiry, with nothing for you to sign. More collateral on the same position moves its liquidation price away, so the position can survive the wick.
2. **Inside the order ticket.** The Venue page is a perp order ticket with one extra checkbox: add a shield. One signature places the order, buys the cover and sets up the margin delivery. The ticket is embeddable (`/embed/ticket`), and a venue can make the same two calls from its own ticket. The perp order on that page is simulated; the shield, the delegation and the top-up are real devnet transactions.
3. **A vault for the selling side.** Anyone can underwrite. Deposit USDC into a daily series; when deposits close, the program spreads it over that day's pools and allows it nowhere else. When the pools resolve, the series settles and depositors withdraw pro rata: premiums when prices stay away from the strikes, less cover paid when they touch. In tests an untouched pool returned 100.67 per 100, a touched one 84.79.

Also: SOL, BTC and ETH ladders with Day and Week expiries, live Phoenix positions (read-only from mainnet), manual positions for any venue, instant claim at the touch, selling cover back early, a "prove a touch" button, a seven-day replay of shielded vs unshielded trades, browser alerts, and an installable app.

## How it works

```
 Trader ──buy YES──▶ pm-AMM pool (one per strike × expiry) ◀── LPs / Stave vault
                         ▲  authority: Stave program PDA
 Pyth signed price ──touch──▶ Stave program ──resolve (CPI)──┘
                                 │
                                 └─ auto_claim: YES + NO → redeem_pair → owner's margin account
```

- **Barrier markets.** Each shield is YES shares in a binary market on "SOL touches K before T". One YES pays 1 USDC. Unlike a put, it pays on the path, so it pays on the wick.
- **Priced by the PREDICT pm-AMM.** Each strike is a pm-AMM pool, so the premium is the pool's price. The app shows a fair price beside it: the touch probability under GBM with last week's realised volatility (Phoenix candles, ×1.2). A keeper rebalancer keeps pools near fair, within a budget.
- **Settled by Pyth, not by a person.** A touch is a fully verified Pyth price update inside the window at or through the strike. Anyone can submit one, including after the fact, from Hermes history, within a 10-minute grace period. The Stave program is the markets' only authority and resolves them by CPI. Nobody, including the builders, can set an outcome.
- **Paid at the touch.** The pm-AMM only pays after expiry, so at a touch the program pairs each recorded YES with a NO (worthless once touched) and `redeem_pair` returns 1 USDC immediately.

### Components

| Part | Stack | Role |
|---|---|---|
| `programs/shield` | Rust, Anchor 1.1, `declare_program!` for the pm-AMM, Pyth receiver | Markets, Pyth touch verification, resolution by CPI, shield records, instant claim, margin accounts and `auto_claim`, the underwriting vault |
| `apps/keeper` | Node 22, Hono, SQLite | Creates the ladder, watches Hermes and proves touches, resolves, rebalances, auto-claims to margin, runs vault series, indexes stats |
| `apps/web` | Next.js on Vercel | Positions, shields, markets, earn and vault, venue ticket, replay, stats, docs |
| `packages/sdk` | TypeScript | PDAs, pricing, strike and expiry choice, parameters, vault maths |

**Helius** is the RPC for both clusters: devnet sends, and mainnet reads of Phoenix.

## Why Solana

- A premium of a few cents to a few dollars only works with sub-cent fees.
- Pyth's pull oracle lets anyone prove a past price on-chain, which is what makes the touch permissionless.
- Phoenix positions and liquidation prices are readable on-chain.
- The pm-AMM lives here.

## Why the pm-AMM

- Every barrier market has a fixed expiry, and the pm-AMM tapers liquidity toward expiry by design.
- A trader needs a firm premium the moment a strike exists. An AMM quotes at once, an order book needs a market maker per strike, and a parimutuel pool has no price until it closes.
- Outcome tokens are SPL tokens, so a shield can be sold early, paired and redeemed at the touch, and delegated for margin delivery.
- Depth of integration: the Stave program creates every market as its authority, resolves by CPI, pairs and redeems for instant claims, and the vault provides liquidity and unwinds its positions through PDA-signed CPIs.

## Traction

Devnet, as of 2026-12-07 00:30 UTC, from the keeper's indexer ([live](https://shield-keeper.onrender.com/stats), every row links to the explorer on the app's Stats page): 10 wallets, 22 trades, 51.9 mUSDC volume, 1.04 mUSDC pm-AMM fees, 17 shields, 70.9 mUSDC cover sold, 25.0 mUSDC paid out, 60 markets created, 13 touched. Most of this activity is the builders' own testing.

## Limits

- **Devnet play money only.** Selling price protection for real money is regulated in most places; mainnet needs legal review first.
- **It covers a price move only.** Liquidations caused by funding, added size, withdrawn margin or cross-margin losses are not covered. The app says so under every quote, and warns when a position's liquidation moves past its shield.
- **Basis.** A venue's mark price can differ from Pyth; the strike sits 0.25% inside the liquidation price to absorb it.
- **The margin account is Stave's own.** Real "stop the liquidation" needs a venue to accept the payout into its margin; the program side is built and tested.
- **Underwriters can lose.** A touched pool pays cover, so a vault series can settle below its deposits. The pm-AMM pays swap fees to the protocol and market creator, not to LPs; in production, creator fees should go to LPs.
- **The keeper is a convenience, not a trust point.** It creates markets, rebalances and auto-claims. Touches are permissionless, so a missed one can be proven by anyone.

## Run it

Requirements: Node 22, pnpm, and for the program Rust, Solana CLI 4.5 and Anchor 1.1 (we build in WSL).

```bash
pnpm install
cp .env.example .env          # devnet RPC, keeper keypair path, program ids
pnpm -r build
pnpm -r test                  # SDK (71) and keeper (22) tests
pnpm --filter @shield/web dev # http://localhost:3000
pnpm --filter @shield/keeper dev
```

Program (devnet only accepts SBPF v3):

```bash
cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/shield/Cargo.toml --sbf-out-dir target/deploy
cargo test -p shield          # 44 invariant tests on LiteSVM
```

Devnet scripts: `scripts/lifecycle.ts` (create, seed, buy, touch, resolve, claim) and `apps/keeper/src/tools/vault-margin-e2e.ts` (vault series and margin delivery end to end).

## Built during the hackathon

All of Stave was built during the hackathon, starting 6 December 2026. It uses these open-source components: the PREDICT pm-AMM (MIT) and its SDK, the Phoenix Rise SDK, the Pyth SDKs (Hermes client and Solana receiver), Anchor, and `@solana/web3.js` and `@solana/spl-token`.
