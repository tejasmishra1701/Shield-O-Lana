# Shield — Build Spec

Dec 6, 2026 · @Avirat Kaushik

## 1. Start here

Shield lets a perp trader pay a premium so that a price move to their liquidation level pays their margin back. Each shield is a holding of YES shares in a **barrier market**: a binary market on "SOL touches price K before time T", priced by a pm-AMM pool and resolved from Pyth prices.

### How to read this doc

- **Sections 2–3** say what Shield is and how the mechanism works. Read them once, fully, before any code.
- **Sections 4–8** are reference. Read the one for the component you are building.
- **Section 9** is the ordered build plan. Each milestone ends on a completion criterion. Work the milestones in order.
- **Section 6** lists spikes. Each spike settles one unverified integration fact. Run every spike before code that depends on it.
- **Section 12** holds the risks and the fallback for each.

Constants live only in Section 3 (Parameters). The program interface lives only in Section 5. When two sections seem to disagree, those two win.

### Glossary

| Word | Meaning |
|---|---|
| **Barrier market** | A binary market that resolves YES the moment the oracle price reaches the strike before expiry, and NO at expiry otherwise. |
| **Strike (K)** | The price level the market watches. |
| **Direction** | `Below` (pays if price falls to K; protects longs) or `Above` (pays if price rises to K; protects shorts). |
| **Expiry (T)** | The time after which the market can no longer be touched. |
| **Touch** | A signed Pyth price inside the market window that is at or beyond K. One touch resolves the market YES. |
| **Ladder** | The fixed grid of strikes and expiries on which markets may exist. |
| **Shield** | A user's purchase of YES shares in one barrier market, linked to a perp position. |
| **Cover** | The USDC a shield pays on a touch. One YES share pays 1 USDC. |
| **Premium** | What the user pays for the YES shares. |
| **Fair price** | The model probability of a touch (Section 3). The AMM price should track it. |
| **Keeper** | The off-chain bot that creates ladder markets, submits touches, expires markets and keeps the AMM near fair price. |

## 2. Product

Shield sells one thing: a payout if price touches a level before a deadline. Traders buy it at their liquidation level so a wick that closes their position also returns their margin.

### Users

| User | What they want | What they do in Shield |
|---|---|---|
| **Trader** | Keep their margin if a wick liquidates them | Buys YES in the barrier market at their liquidation level |
| **Speculator** | Bet on "will SOL touch K by Friday" | Trades YES or NO in any ladder market |
| **Liquidity provider** | Earn fees | Deposits into pm-AMM pools (in the MVP this is the keeper's treasury) |

The trader is the hero user. The speculator is the natural counterparty.

### The promise, in exact words

UI copy and the pitch use this wording:

> If SOL touches **K** before **expiry**, Shield pays you **your cover** in USDC.

A position row says "Protected down to K" for a long and "Protected up to K" for a short, with K shown as a price.

The promise covers a price move. A liquidation with any other cause pays nothing: funding payments, added size, withdrawn margin, or losses on other positions in a cross-margin account. The Shield sheet states this in one line under the quote.

### Flows

1. **Protect a position.** Connect wallet. The Positions page lists open Phoenix perps with entry, margin, liquidation price and distance to liquidation. Tap **Shield**. The sheet shows the strike K, the window options, the cover (default: the position's margin), the premium and the fair price. Confirm. One transaction buys the YES shares and records the shield.
2. **Touch and claim.** The keeper submits the touch. My Shields shows "Touched at price X, time. Claim your cover". One transaction redeems (Section 3, Payout timing).
3. **Expiry.** No touch by T: the shield shows "Expired". The row offers **Renew** on the next window.
4. **Drift warning.** If the position's liquidation price moves past K (the user added leverage), the row shows "Under-protected: liquidation at L comes before your shield at K" and offers a new shield.
5. **Manual position.** A user with no Phoenix position enters asset, side, entry price, leverage and margin. Shield estimates the liquidation price and runs flow 1. This serves traders on any venue and is the demo path.
6. **Speculate.** The Markets page lists every open ladder market with YES and NO prices. A market page lets anyone buy or sell either side.

### Screens

| Screen | Purpose |
|---|---|
| Positions | Open perps with a Shield button per row; manual-position entry |
| Shield sheet | Quote and confirm |
| My Shields | Active, touched (claimable), expired |
| Markets | Ladder grid: strikes by expiry, YES price in each cell |
| Market | Trade YES/NO, price chart vs fair price, resolution rule |
| Stats | Users, trades, volume, fees, cover sold, payouts |

### MVP scope

- **In:** SOL only; `Below` and `Above` markets; daily and weekly expiries; devnet play money (mUSDC); Phoenix positions read live from mainnet; manual positions; keeper; stats.
- **Stretch, in this order:** instant payout on touch; BTC and ETH; one-tap Renew; LP vault with shares; notifications on touch.

## 3. Mechanism

A barrier market is a pm-AMM binary market whose outcome the Shield program decides from Pyth prices. The Shield program's PDA is the pm-AMM market authority, so no person can set an outcome.

### Resolution rules

1. **Touch.** Anyone may submit a fully verified Pyth price update for the market's feed. It counts when its `publish_time` lies in `[open_ts, expiry_ts]` and its price is at or beyond the strike (`<= K` for `Below`, `>= K` for `Above`). The first valid touch marks the market `Touched`.
2. **Late proof.** A touch may be submitted until `expiry_ts + TOUCH_GRACE`. The price must still carry a `publish_time` inside the window. Pyth's Hermes serves historical signed updates, so a missed wick can be proven after the fact.
3. **Resolve.** After `expiry_ts`, anyone may call `resolve`. A `Touched` market resolves YES at once. An untouched market resolves NO once the grace period has passed.
4. **At creation** the strike must sit on the far side of the current price (`K < spot` for `Below`), proven with a fresh Pyth update.

### Payout timing

The pm-AMM accepts `resolve_market` only after `end_ts`. A touched shield therefore pays at expiry through `claim_winnings` (1 USDC per YES share).

Between touch and expiry the trader has two exits:

- **Sell** the YES shares back to the pool at the market price.
- **Instant claim (stretch, Section 9 M6).** The treasury's NO tokens are worthless after a touch. The program hands the trader one NO per recorded YES, and the trader calls pm-AMM `redeem_pair` (1 YES + 1 NO returns 1 USDC at any time).

### Choosing the strike

Let L be the position's liquidation price and S the spot price.

- **Long:** K = L × (1 + `BASIS_BUFFER`), rounded **up** to the strike step. Direction `Below`.
- **Short:** K = L × (1 − `BASIS_BUFFER`), rounded **down** to the strike step. Direction `Above`.
- Refuse to quote when K is within `MIN_DISTANCE` of S. The sheet says "Too close to liquidation to shield".

Rounding toward spot means a price-driven liquidation always implies a touch.

### Choosing the expiry

Expiries sit on fixed UTC boundaries so that traders share pools.

- **Day:** the next 00:00 UTC that is at least `MIN_DAY_LEAD` away.
- **Week:** the next Friday 00:00 UTC that is at least `MIN_WEEK_LEAD` away.
- **Demo:** now + 10 minutes. Enabled by a flag; used for tests and the demo video.

### Sizing and premium

- Cover C = the USDC the trader wants back. Default: the position's margin.
- Shares to buy = C (one YES pays 1 USDC).
- Premium = the USDC needed to buy C YES shares from the pool, plus the pm-AMM's 2% fee on the USDC leg.
- The pm-AMM SDK's `estimateSwapOutput` ignores the fee. Quote on `0.98 × amountIn`, and binary-search `amountIn` until the output reaches C.
- Set `min_output` to C × (1 − `SLIPPAGE`).

### Fair price

The fair price is the probability that a geometric Brownian motion with no price drift touches K before T. The keeper uses it to seed each pool and to keep the pool price honest. The UI shows it beside the pool price.

```ts
// packages/sdk/src/pricing.ts  (single source of truth for the formula)
const YEAR = 31_536_000;

export function touchProbability(
  spot: number, strike: number, sigmaAnnual: number, secondsToExpiry: number
): number {
  if (secondsToExpiry <= 0) return 0;
  if (strike === spot) return 1;
  const below = strike < spot;
  const tau = secondsToExpiry / YEAR;
  const s = sigmaAnnual * Math.sqrt(tau);
  const half = 0.5 * sigmaAnnual * sigmaAnnual * tau;
  const b = Math.log(strike / spot);
  const z = below ? b : -b; // always negative
  const p = below
    ? normCdf((z + half) / s) + (spot / strike) * normCdf((z - half) / s)
    : normCdf((z - half) / s) + (spot / strike) * normCdf((z + half) / s);
  return Math.min(1, Math.max(0, p));
}
```

Test vectors (spot 150, strike 136.5, sigma 0.80):

| Seconds to expiry | Expected | Tolerance |
|---|---|---|
| 86,400 (1 day) | 0.0255 | ± 0.001 |
| 604,800 (7 days) | 0.413 | ± 0.003 |

**Volatility.** `sigmaAnnual` = realised volatility of 1-hour log returns over the last 7 days (Phoenix candles API), annualised, times `VOL_MARKUP`, clamped to `[VOL_FLOOR, VOL_CAP]`.

### Worked example

SOL trades at 150. A trader is long 10x with 100 USDC margin. Liquidation price L = 136.05.

- K = 136.05 × 1.0025 = 136.39, rounded up to the 0.50 step = **136.50**.
- Day window: fair price 2.55%. Cover 100 costs about **2.6 USDC** plus slippage.
- Week window: fair price 41%. Cover 100 costs about **41 USDC**.

The premium is the market's odds of a touch. It is cheap for a day at moderate leverage and expensive for a week at high leverage. The sheet shows both windows so the trader sees this.

### Why a pm-AMM, and where it does not fit

- **Fits:** every market has a known expiry, and the pm-AMM tapers liquidity as expiry nears (`L_eff = L_0 × sqrt(T − t)`). An AMM gives a firm quote the moment a strike is created, which lazily created strikes need. A parimutuel pool has no price before close, and an order book would need a market maker on every strike.
- **Does not fit:** the pm-AMM models an outcome known only at expiry. A barrier market can become certain early. The pool price follows the fair price only because someone trades it there, so the keeper's rebalancer is part of the mechanism.

### Parameters

This table is the only place these values are defined. Code reads them from `packages/sdk/src/params.ts`.

| Name | Value | Meaning |
|---|---|---|
| `STRIKE_STEP` | SOL 0.50, ETH 10, BTC 250 (USD) | Strike grid |
| `BASIS_BUFFER` | 0.25% | Strike sits this far inside the liquidation price |
| `MIN_DISTANCE` | 1% | Minimum gap between K and spot at purchase |
| `MIN_DAY_LEAD` | 3 hours | Minimum life of a Day market at purchase |
| `MIN_WEEK_LEAD` | 24 hours | Minimum life of a Week market at purchase |
| `TOUCH_GRACE` | 600 seconds | Window for late touch proofs after expiry |
| `CREATE_MAX_PRICE_AGE` | 60 seconds | Oldest Pyth price `create_market` accepts |
| `SLIPPAGE` | 1% | Default `min_output` tolerance |
| `SEED_USDC` | 100 | Treasury liquidity per new market |
| `MAX_COVER_SHARE` | 25% | Largest cover as a share of the pool's YES reserve |
| `MANUAL_MAINT_MARGIN` | 1% | Maintenance margin assumed when estimating a manual position's liquidation price |
| `VOL_MARKUP` | 1.2 | Multiplier on realised volatility |
| `VOL_FLOOR`, `VOL_CAP` | 0.40, 2.00 | Clamp on annualised volatility |
| `INIT_PRICE_BPS` | fair price, clamped to [100, 9900] | pm-AMM `initial_price_bps` |
| `REBALANCE_BAND` | 2 percentage points or 25% relative, whichever is larger | Gap that triggers the rebalancer |
| `REBALANCE_BUDGET` | 10 USDC per market per hour | Cap on rebalancer spending |
| `CORE_LADDER_DAY` | Below −3, −5, −8, −10%; Above +3, +5, +10% | Strikes pre-created for each Day expiry |
| `CORE_LADDER_WEEK` | Below −10, −15, −20% | Strikes pre-created for each Week expiry |
| Pyth feed, SOL/USD | `0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` | Confirm in spike S3 |

## 4. Architecture

Shield has four parts of its own: an Anchor program, a keeper service, a web app and a shared TypeScript SDK. All transactions run on **devnet**. Phoenix data is read from **mainnet** and never written.

### Components

| Component | Runs on | Responsibility |
|---|---|---|
| **Shield program** | Solana devnet | Barrier market state. Verifies touches. Is the pm-AMM market authority and resolves by CPI. |
| **pm-AMM** (external) | Solana devnet | YES/NO mints, pools, swaps, payouts. |
| **Pyth** (external) | Hermes API + receiver program | Signed prices, posted on-chain when a transaction needs one. |
| **Phoenix** (external) | Solana mainnet + HTTP API | Trader positions, liquidation price, candles. |
| **Keeper** | Node service, always on | Creates and seeds markets, submits touches, resolves, rebalances, serves quotes and stats. |
| **Web app** | Next.js on Vercel | UI. Builds and sends user transactions. |
| `@shield/sdk` | Shared package | PDAs, instruction builders, pricing, strike and expiry selection, parameters. |
| **Helius** | RPC for both clusters | Mainnet simulation calls for Phoenix views, devnet sends, webhook on the Shield program for stats. |

### Data flows

1. **Create a market.** Keeper posts a Pyth update, calls `shield.create_market` (CPI into pm-AMM `initialize_market` with the authority PDA as signer), then calls pm-AMM `deposit_liquidity` from the treasury wallet.
2. **Buy a shield.** Web app asks the keeper for a quote. The user signs a pm-AMM `swap` (`UsdcToYes`) and a `shield.record_shield`.
3. **Touch.** Keeper watches the Hermes price stream. On a crossing it posts that update and calls `shield.touch`.
4. **Resolve and claim.** After expiry the keeper calls `shield.resolve` (CPI into pm-AMM `resolve_market`). The user calls pm-AMM `claim_winnings`.
5. **Read positions.** Web app calls a Next.js route, which uses the Phoenix Rise SDK against mainnet and returns positions with liquidation prices.

### Repository layout

```
shield/
  CLAUDE.md
  docs/
    SPEC.md            # this document, exported as Markdown
    SPIKES.md          # one entry per spike: question, result, date
  programs/shield/     # Anchor program
  packages/sdk/        # @shield/sdk
  apps/keeper/         # Node service
  apps/web/            # Next.js app
  scripts/             # devnet lifecycle scripts used by spikes and tests
```

### Stack

| Layer | Choice | Note |
|---|---|---|
| Program | Rust + Anchor | Pin the Anchor version the pm-AMM repo uses (spike S1). |
| CPI into pm-AMM | `declare_program!` from the pm-AMM IDL | Fallback: hand-built `invoke_signed`. |
| Pyth on-chain | `pyth-solana-receiver-sdk` | Fallback on a version clash: `pyth-min`, or manual Borsh parse with an owner check. |
| Workspace | pnpm workspaces, TypeScript | Keep a single copy of `@solana/web3.js`. |
| Keeper | Node 22, Hono, better-sqlite3, vitest |  |
| Web | Next.js App Router, Tailwind, wallet-adapter (Solflare first), pm-AMM burner wallet |  |
| External SDKs | `@pm-amm/sdk`, `@ellipsis-labs/rise`, `@pythnetwork/hermes-client`, `@pythnetwork/pyth-solana-receiver` |  |

### Environment variables

| Variable | Used by | Value |
|---|---|---|
| `HELIUS_API_KEY` | keeper, web (server routes only) | From the Helius dashboard |
| `DEVNET_RPC_URL`, `MAINNET_RPC_URL` | keeper, web | Helius endpoints |
| `KEEPER_KEYPAIR` | keeper | Path or base58. Devnet only. This wallet is also the treasury. |
| `SHIELD_PROGRAM_ID` | all | Set after first deploy |
| `PM_AMM_PROGRAM_ID` | all | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| `COLLATERAL_MINT` | all | mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 decimals) |
| `HERMES_URL` | keeper, web | `https://hermes.pyth.network` |
| `PHOENIX_API_URL` | web | `https://perp-api.phoenix.trade` |
| `ENABLE_DEMO_EXPIRY` | keeper, web | `true` in development |

The pm-AMM program ID is the same on mainnet, where it handles real USDC. Every Shield transaction uses the devnet RPC and the devnet mint.

## 5. On-chain program

The Shield program records barrier markets, verifies touches, and signs pm-AMM calls as the market authority. Markets and shields hold no user funds. Two opt-in features added after the MVP do: the underwriting vault and margin accounts (below).

### Accounts

| Account | Seeds | Fields |
|---|---|---|
| `Config` | `["config"]` | `admin`, `keeper`, `pm_amm_program`, `collateral_mint`, `touch_grace_secs`, `paused`, `bump` |
| `Authority` | `["authority"]` | No data. Signs CPIs. Owns the mUSDC token account that receives the creator half of pm-AMM fees. |
| `BarrierMarket` | `["barrier", feed_id, [direction], strike_e8 (u64 LE), expiry_ts (i64 LE)]` | `feed_id [u8;32]`, `direction u8`, `strike_e8 u64`, `open_ts i64`, `expiry_ts i64`, `pm_market Pubkey`, `pm_market_id u64`, `status u8`, `touch_price_e8 i64`, `touch_publish_time i64`, `touched_by Pubkey`, `total_cover u64`, `shield_count u32`, `bump` |
| `Shield` | `["shield", barrier_market, owner, shield_id (u64 LE)]` | `owner`, `barrier_market`, `cover u64`, `premium_paid u64`, `venue u8`, `position_ref [u8;32]`, `created_ts i64`, `claimed bool`, `bump` |

- `status`: 0 `Open`, 1 `Touched`, 2 `ResolvedYes`, 3 `ResolvedNo`.
- `direction`: 0 `Below`, 1 `Above`.
- `strike_e8`: price × 10^8, matching Pyth's exponent of −8 for USD crypto feeds. `touch` rejects a price update whose exponent differs.
- `pm_market_id`: the first 8 bytes (LE) of `sha256("shield" || barrier_market_pubkey)`. The pm-AMM market PDA is `["market", pm_market_id LE]` under the pm-AMM program.
- `venue`: 0 manual, 1 Phoenix, 2 bought inside a venue's order ticket. `position_ref` is the Phoenix trader account, a hash of the venue's order id, or zeroes. The top bit (`0x80`) is set by `auto_claim` and cannot be set by a buyer: the cover was paid as margin.

Vault and margin accounts:

| Account | Seeds | Fields |
|---|---|---|
| `Vault` | `["vault", vault_id (u64 LE)]` | `vault_id`, `deposits_close_ts i64`, `settle_ts i64`, `total_shares u64`, `total_deployed u64`, `open_allocations u32`, `settled bool`, `final_assets u64`, `final_shares u64`, `bump`, `auth_bump` |
| Vault authority | `["vault_auth", vault]` | No data. Owns the series' token accounts, signs its pm-AMM calls, pays its LP positions' rent. |
| Vault collateral | `["vault_usdc", vault]` | Token account of the collateral mint, owned by the vault authority. The only collateral account any vault instruction accepts: a substitute fails with `ConstraintSeeds`, so nobody can settle a series against an empty account. |
| `VaultPosition` | `["vpos", vault, owner]` | `owner`, `vault`, `shares u64`, `bump` |
| `Allocation` | `["alloc", vault, barrier_market]` | `vault`, `barrier_market`, `deployed u64`, `bump`. Exists while the series has capital in that pool. |
| `MarginAccount` | `["margin", owner]` | `owner`, `restored_total u64`, `bump` |
| Margin collateral | `["margin_usdc", owner]` | mUSDC token account owned by `Authority`. |

- A series is named by its Day expiry: `vault_id = expiry_ts`, `deposits_close_ts = expiry_ts − 20 h`, `settle_ts = expiry_ts + touch grace + 5 min` (`packages/sdk/src/vault.ts`).
- Shares are issued 1:1 with mUSDC and only before `deposits_close_ts`, so no depositor can enter a series whose value has moved.

### Instructions

| Instruction | Signer | What it does | Rejects when |
|---|---|---|---|
| `initialize(keeper, touch_grace_secs)` | admin | Creates `Config`. | Already initialised |
| `create_market(feed_id, direction, strike_e8, expiry_ts, initial_price_bps, name)` | keeper | Reads a Pyth update no older than 60 s. Creates `BarrierMarket` with `open_ts = now`. CPIs pm-AMM `initialize_market(pm_market_id, expiry_ts, name, initial_price_bps)` signed by `Authority`. | Signer is not `config.keeper`; `expiry_ts < now + 300`; strike on the wrong side of the current price; paused |
| `touch()` | anyone | Reads a `PriceUpdateV2` account. Sets `status = Touched` and stores price, time and caller. | Status not `Open`; `now > expiry_ts + grace`; verification level not `Full`; wrong feed; exponent not −8; `publish_time` outside `[open_ts, expiry_ts]`; price not at or beyond the strike |
| `resolve()` | anyone | CPIs pm-AMM `resolve_market(Yes or No)` signed by `Authority`. Sets `ResolvedYes` or `ResolvedNo`. | `now <= expiry_ts`; status `Open` and `now <= expiry_ts + grace`; already resolved |
| `record_shield(shield_id, cover, premium_paid, venue, position_ref)` | owner | Creates `Shield`. Adds to `total_cover` and `shield_count`. | Market not `Open`; owner's YES token balance below `cover`; `cover == 0` |
| `mark_claimed()` | owner | Sets `claimed = true`. Sent in the same transaction as pm-AMM `claim_winnings`. | Market not `ResolvedYes`; already claimed |
| `sweep_fees(amount)` | admin | Moves mUSDC from the `Authority` token account to the treasury. | Not admin |

| `vault_create(vault_id, deposits_close_ts, settle_ts, rent_lamports)` | keeper | Creates `Vault` and its collateral account; sends `rent_lamports` to the vault authority. | Not keeper; `deposits_close_ts <= now`; `settle_ts <= deposits_close_ts` |
| `vault_deposit(amount)` | owner | Moves mUSDC into the series, issues shares at par. | Paused; `amount == 0`; `now >= deposits_close_ts`; settled |
| `vault_deploy(amount)` | keeper | CPIs pm-AMM `deposit_liquidity` signed by the vault authority; creates or grows the `Allocation`. | Not keeper; `now < deposits_close_ts`; settled; market not `Open`; market expires after `settle_ts`; `amount == 0` or above the idle balance |
| `vault_unwind()` | anyone | CPIs `claim_lp_residuals` then `claim_winnings` for the winning side; closes the `Allocation`. The LP position is checked by its pm-AMM seeds, so the residual claim cannot be skipped. | Market not resolved |
| `vault_settle()` | anyone | Records `final_assets` (the collateral balance) and `final_shares`. | Already settled; nothing was deployed; an allocation is still open; `now < settle_ts` |
| `vault_withdraw()` | owner | Pays the position and closes it: at par while nothing is deployed, `shares × final_assets / final_shares` (floor) after settlement. | No shares; capital deployed and not settled |
| `open_margin()` | owner | Creates `MarginAccount` and its collateral account. | Already open |
| `margin_withdraw(amount)` | owner | Moves mUSDC from the margin collateral to the owner. | Not the owner; `amount == 0`; above the balance |
| `auto_claim()` | anyone | Pays a shield into its owner's margin account. Moves `cover` YES from the owner (SPL delegation to `Authority`) into escrow; while `Touched`, takes `cover` NO from the caller and CPIs `redeem_pair`; after `ResolvedYes`, CPIs `claim_winnings`. Sends the proceeds to the owner's margin collateral, sets `claimed` and the `0x80` venue bit. | Market not `Touched` or `ResolvedYes`; already claimed; YES not delegated to `Authority` for at least `cover`; margin accounts not the shield owner's |

### Events

`MarketCreated`, `Touched`, `Resolved`, `ShieldRecorded`, `ShieldClaimed`, `VaultDeposited`, `VaultDeployed`, `VaultSettledEvent`, `VaultWithdrawn`, `AutoClaimed`. Each carries the `barrier_market` key, a timestamp and the fields its name implies. The stats indexer reads these.

### Invariants

Each has a program test (Section 10).

1. A market resolves YES only when a touch is recorded. No instruction lets any key set an outcome.
2. A touch needs a fully verified Pyth update for the market's own feed with `publish_time` inside `[open_ts, expiry_ts]`.
3. An untouched market resolves NO only after `expiry_ts + touch_grace_secs`.
4. `create_market` cannot create a market that is already touchable.
5. Outside `sweep_fees`, the program moves tokens only for the vault and for margin accounts, and each path has one destination:
   - a depositor's mUSDC goes into the series and comes back only to that depositor, at par before any deploy and pro rata after settlement; the sum paid out never exceeds `final_assets`;
   - series capital leaves only into this program's own `Open` markets that expire by `settle_ts`, and returns only to the series;
   - `auto_claim` pays only the shield owner's margin account, only for a touched market, only the delegated cover, once;
   - margin collateral leaves only to its owner.

### pm-AMM facts this design relies on

| Fact | Source | Status |
|---|---|---|
| `initialize_market(market_id u64, end_ts i64, name string, initial_price_bps u16)`; `end_ts` in `[now + 300 s, now + 50 y]` | API reference | Read |
| `resolve_market(winning_side)` only after `end_ts`; signer must equal `market.authority` | API reference | Read |
| `swap(direction, amount_in u64, min_output u64)`; directions `UsdcToYes`, `UsdcToNo`, `YesToUsdc`, `NoToUsdc`, `YesToNo`, `NoToYes` | API reference | Read |
| `redeem_pair` burns 1 YES + 1 NO for 1 USDC, before or after resolution | API reference | Read |
| 2% fee on the USDC leg: half to the protocol, half to `market.authority`; none to LPs | API reference | Read |
| First `deposit_liquidity` sets `l_zero` at the seed price | API reference | Read |
| A PDA of another program can be the authority and sign by CPI | Other hackathon entries do this | **Spike S2** |
| Compute cost of `initialize_market` and `resolve_market` under CPI | Not documented | **Spike S2** |

## 6. External integrations and spikes

Eight spikes settle the integration facts this spec could not confirm from documentation. Run them in milestone M0 and write each result in `docs/SPIKES.md`. When a spike fails, apply its fallback and note the change there.

### pm-AMM (PREDICT)

Read these first: [HACKATHON.md](https://github.com/sparkfun-labs/pm-amm/blob/main/HACKATHON.md), the [API reference](https://github.com/sparkfun-labs/pm-amm/blob/main/doc/api-reference.md), `packages/sdk/llms.txt` in the [repo](https://github.com/sparkfun-labs/pm-amm) for full SDK signatures, and `examples/quickstart-devnet/index.cjs`.

- **Faucet:** `POST https://pm-amm-devnet.vercel.app/api/faucet` with body `{"wallet":"<pubkey>"}` gives 1,000 mUSDC, once per wallet per hour.
- **SDK:** `@pm-amm/sdk`. Writes are `client.send.*`, builders are `client.ix.build*`, reads are `fetchMarket` and `fetchAllMarkets(443)`. Math helpers: `estimateSwapOutput`, `priceFromReserves`, `i80f48ToNumber`.
- **Current price:** `L_eff = i80f48ToNumber(market.lZero) × sqrt(endTs − now)`, then `priceFromReserves(x, y, L_eff)`.
- **Units:** `send.*` takes human USDC units, except `send.swap` and `send.redeemPair`, which take raw 6-decimal units. `ix.*` always takes raw units.
- **Packaging:** under raw Node ESM the SDK import fails on `BN`; use `require()` from `.cjs` or a bundler. Browser bundles need a `Buffer` polyfill.
- **Cost:** creating a market takes about 0.05 SOL of rent. The SDK requests 1,400,000 compute units for a swap.
- **Burner wallets:** `https://predict-pm-amm.dev/burner/burner.ts` and `useBurnerWallet.ts`. Each visitor gets a browser wallet with 1,000 mUSDC and 0.02 SOL.
- **Support:** Telegram `@mathis_btc`, or GitHub issues on the repo.

### Pyth

- **On-chain:** `Account<'info, PriceUpdateV2>` from `pyth-solana-receiver-sdk` checks the owner. Check `verification_level` yourself. For a touch, read the price message directly and compare `publish_time` with the market window; `get_price_no_older_than` is only for `create_market`.
- **Off-chain:** `@pythnetwork/hermes-client` for latest, streamed and historical updates. `@pythnetwork/pyth-solana-receiver` builds the transaction that posts an update and then calls the consumer instruction.
- **Full verification** needs the non-atomic post path (`addPostPriceUpdates`). The atomic path yields a partially verified account, which `touch` rejects.
- Pyth's developer forum confirms the pattern: to settle against a past timestamp, post the crossing update from Hermes.

### Phoenix

Read `https://docs.phoenix.trade/llms.txt` first. SDK: `@ellipsis-labs/rise` ([source](https://github.com/Ellipsis-Labs/rise-public)). API base: `https://perp-api.phoenix.trade`.

```ts
import { createPhoenixClient } from "@ellipsis-labs/rise";

const client = createPhoenixClient({
  apiUrl: process.env.PHOENIX_API_URL,
  rpcUrl: process.env.MAINNET_RPC_URL,
  exchangeMetadata: { stream: false },
});

const trader = await client.api.traders().getTrader(walletPubkey);
const liq = await client.rpc.hawkeye.viewLiquidationPrice({
  authority: walletPubkey, traderPdaIndex: 0, traderSubaccountIndex: 0, symbol: "SOL",
});
// liq.returnData.decoded.liquidationPriceTicks  -> convert with the market's tick size
const bbo = await client.rpc.hawkeye.viewBbo({ symbol: "SOL" }); // decoded.markPriceTicks
```

- Hawkeye is a read-only on-chain simulation and Phoenix calls it the authoritative liquidation view. Hawkeye program: `RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj`.
- Subaccount 0 is the cross-margin account. Isolated positions live in subaccounts 1 and up; query each.
- Candles for volatility: `client.api.candles().getCandlesV2("SOL", { timeframe, from, to, limit })`.

### Helius

Docs: `https://www.helius.dev/docs`. Use Helius RPC on both clusters, the priority-fee estimate for keeper sends, and one webhook on the Shield program address for the stats indexer. Mention Helius in the submission.

### Spikes

| ID | Question | Method | Pass when | Fallback |
|---|---|---|---|---|
| **S1** | Which Anchor and Solana versions does pm-AMM use, and does `pyth-solana-receiver-sdk` build beside them? | Read the pm-AMM `Anchor.toml` and `Cargo.toml`. Build an empty program with both dependencies. | `anchor build` succeeds | `pyth-min`, or a manual Borsh parse of `PriceUpdateV2` with an owner check |
| **S2** | Does the full pm-AMM lifecycle work with a PDA authority, and what does each CPI cost? | Script: CPI `initialize_market` with a PDA signer (300 s expiry); treasury deposits 20 mUSDC; a second wallet swaps 2 mUSDC to YES through the SDK; after expiry CPI `resolve_market`; claim. Log compute units. | The script ends with a successful claim | Raise the compute limit. If the SDK cannot derive the creator fee account for an off-curve owner, build the swap with `client.ix.buildSwap` and pass the account. Last resort: keeper key as authority, stated as a trust trade-off in the README. |
| **S3** | Do Pyth posts work on devnet as assumed? | Post a latest and a 10-minute-old SOL/USD update with full verification. A test instruction logs feed id, price, exponent, `publish_time`, verification level. Confirm the feed id and the receiver program id on devnet. | Both updates are read on-chain | Use the feed and receiver ids the Pyth docs list for devnet |
| **S4** | Do `swap` and `record_shield` fit in one transaction? | Measure compute units consumed by a swap. | Decision written: one transaction or two | Two transactions; the UI sends them back to back |
| **S5** | Do Phoenix reads return positions and a liquidation price? Does Phoenix run on devnet? Which price defines the mark? | Run the snippet above on a mainnet wallet with an open SOL position. Search `llms-full.txt` for devnet, mark price and oracle. | Liquidation price within 0.5% of the Phoenix UI | The cache-backed estimator from the Phoenix margin docs; then manual positions only |
| **S6** | After a first deposit at a 5% initial price, which tokens does the LP hold, and when can it claim them? | Deposit, then read `LpPosition` and call `claim_lp_residuals`. | Written answer | Drop M6 |
| **S7** | Does a Helius webhook fire for Shield program transactions on devnet? | Register one; send a `touch`. | Payload received | Poll `getSignaturesForAddress` every 30 s |
| **S8** | How much mUSDC can the treasury gather? | Ask `@mathis_btc` for 20,000 mUSDC and 5 SOL for the keeper wallet. | Treasury holds at least 2,000 mUSDC | Claim from several wallets hourly; set `SEED_USDC` to 50 |

## 7. Keeper service

The keeper is one always-on Node process that owns the treasury wallet. It runs five jobs and serves a small HTTP API. Anyone can submit a touch or a resolve, so the keeper is a convenience and never a point of trust.

### Jobs

| Job | Runs | Does |
|---|---|---|
| **ladder** | Every 15 min | For the current Day and Week expiries, ensures every core-ladder market exists and is seeded with `SEED_USDC`. |
| **watcher** | Continuously | Subscribes to the Hermes stream for each feed. On every update, checks all `Open` markets. On a crossing, posts that update and calls `touch`. Retries three times. |
| **backfill** | On start, then every 10 min | For each `Open` market, reads 1-minute candle lows and highs since the last check. If a candle crossed the strike, fetches Hermes updates inside that minute until one is at or beyond the strike, then calls `touch`. |
| **vault** | Every minute | Keeps the next Day series open for deposits. After a series closes, spreads its idle capital evenly over that day's open pools (`vault_deploy`). Unwinds resolved pools and settles the series. |
| **margin** | After each touch, then every minute | For touched markets, finds unclaimed shields whose YES is delegated to `Authority` and whose owner has a margin account, sources NO from the treasury (residuals, then its liquidity) and calls `auto_claim`. Short of NO, the claim waits for the YES resolution, which needs none. |
| **resolver** | Every minute | Past expiry: resolves `Touched` markets at once and `Open` markets after the grace period. |
| **rebalancer** | Every 5 min | Compares pool price with fair price. Outside `REBALANCE_BAND`, trades a small clip toward fair: buys YES when the pool is cheap, sells YES or buys NO when it is rich. Capped per market per hour. |

### HTTP API

| Route | Returns |
|---|---|
| `GET /health` | Job heartbeats, treasury balances |
| `GET /markets` | Every market: direction, strike, expiry, status, pool price, fair price, reserves |
| `GET /quote?asset&side&liq&cover&window` | `strike`, `expiry`, `barrierMarket`, `pmMarket`, `exists`, `fairPrice`, `poolPrice`, `amountIn`, `minOutput`, `premium`, `fee` |
| `POST /markets/ensure` | Creates and seeds an on-grid market that does not exist yet. Rate-limited. |
| `POST /faucet` | Proxies the pm-AMM faucet for a wallet |
| `GET /stats` | Users, trades, volume, fees, cover sold, payouts |
| `POST /webhooks/helius` | Ingests Shield program events |

### Rules

- `GET /quote` applies the strike and expiry rules from Section 3 and nothing else. The web app never computes a strike itself.
- A quote for a market that does not exist returns `exists: false` with the fair price. The app then calls `POST /markets/ensure` and re-quotes.
- Every send uses the Helius priority-fee estimate and confirms before the job moves on.
- State lives in SQLite: a market cache, an events table and a shields table. The chain is the source of truth; the database can be rebuilt from it.
- Stats definitions: a **user** is a distinct signer of a swap on a Shield market or of `record_shield`. **Volume** is the USDC leg of swaps. **Fees** are 2% of volume.

## 8. Web app

The web app renders the six screens from Section 2 and supports two wallet modes. It builds transactions in the browser and takes every strike, quote and statistic from the keeper.

### Wallet modes

| Mode | For | Notes |
|---|---|---|
| **Burner** | First-time and campus users | The pm-AMM burner wallet: created in the browser, funded by the faucet. Positions come from manual entry or a watched address. |
| **Connected** | Traders with a Phoenix account | wallet-adapter, Solflare listed first. The public key drives mainnet reads; signing happens on devnet. Show a one-line hint to switch the wallet to devnet. |

A **Watch address** field lets any user load the Phoenix positions of any wallet, read-only. It is how a burner user shields a real position.

A banner on every page reads: "Devnet play money. Phoenix positions are live mainnet data."

### Routes

| Route | Screen | Data |
|---|---|---|
| `/` | Positions | `/api/positions?wallet=` (Next.js route using the Rise SDK), manual positions from local storage |
| `/shields` | My Shields | `Shield` accounts by owner, joined with market status and pool price |
| `/markets` | Markets | Keeper `GET /markets` |
| `/markets/[id]` | Market | pm-AMM market account, keeper fair price |
| `/stats` | Stats | Keeper `GET /stats` |
| `/earn` | Earn | Pools and LP positions; vault series, allocations and positions read from the program (`/api/vault`) |
| `/venue` | Venue | A simulated perp order ticket with the shield built in: one signature buys the shield, records it with `venue = 2`, opens the margin account and delegates the payout. Orders live in local storage |
| `/embed/ticket` | Embeddable ticket | The same ticket with no site chrome, for an iframe |

`/api/positions` returns, per position: `symbol`, `side`, `sizeBase`, `entryPrice`, `markPrice`, `collateralUsd` (of the subaccount), `liqPrice`, `subaccount`.

### Shield sheet

Contents, top to bottom:

1. Position summary: side, size, entry, liquidation price.
2. "Protected down to K" (or "up to K").
3. Window tabs **Day** and **Week**. Each shows expiry in local time, the premium and the odds of a touch.
4. Cover selector: 25%, 50%, 100% of the default cover. The default is the subaccount collateral for a Phoenix position and the margin for a manual one. The cap is `MAX_COVER_SHARE` of the pool's YES reserve.
5. Premium, pool price and fair price.
6. The exclusion line from Section 2.
7. Button: "Shield for {premium} USDC".

States: loading quote; market missing ("Creating market", then re-quote); ready; too close to liquidation; balance too low (offer the faucet); transaction pending; done.

### Shield row states

| State | Shows | Action |
|---|---|---|
| Active | Countdown, current value of the shares | Sell |
| Under-protected | Liquidation price has moved past K | New shield |
| Touched, before expiry | Touch price and time, countdown to payout | Sell now |
| Claimable | Cover amount | Claim |
| Claimed | Amount and transaction link |  |
| Expired | "No touch" | Renew |

### Manual position

Fields: asset, side, entry price, leverage, margin, and liquidation price.

The liquidation price is prefilled with an estimate and stays editable. A caption says: "Use the liquidation price your venue shows." The estimate is deliberately early: `entry × (1 − 1/leverage + MANUAL_MAINT_MARGIN)` for a long and `entry × (1 + 1/leverage − MANUAL_MAINT_MARGIN)` for a short.

### Copy rules

- Use the promise wording from Section 2 everywhere.
- Show prices as USD with two decimals and amounts as USDC.
- Say "odds of a touch", never "risk score".

## 9. Build plan

Submissions close **Tuesday 8 December 2026, 16:00 ET**, which is **Wednesday 9 December, 02:30 IST**. The plan freezes features at 18:00 IST on Tuesday and submits by 23:30 IST, three hours early. It budgets about 36 working hours.

### Milestones

Work them in order. A milestone is done only when its criterion is met on devnet.

| ID | Goal | Budget | Done when |
|---|---|---|---|
| **M0** | Setup and spikes | 3 h | `docs/SPIKES.md` holds a result for S1 to S8. `anchor build` and `pnpm -r build` pass. The keeper wallet holds SOL and mUSDC. |
| **M1** | Shield program | 7 h | `scripts/lifecycle.ts` runs clean on devnet: it creates two Demo markets (strikes 0.1% and 20% from spot), seeds both, buys YES in both, touches the near one with a posted Pyth update, resolves both after expiry (one YES, one NO), and the YES claim pays 1 mUSDC per share. Every invariant test in Section 10 passes. |
| **M2** | SDK and keeper | 6 h | Pricing test vectors pass. With the keeper running and no manual step, the core ladder exists and a near-spot Demo market is touched and resolved. Executing a `GET /quote` result buys at least `cover × (1 − SLIPPAGE)` YES shares. |
| **M3** | Shield flow in the web app, deployed, with the keeper hosted | 8 h | On the public URL, a fresh burner wallet using only the UI: takes the faucet, enters a manual position, buys a shield on a Demo market, sees it touched, claims after expiry, and its balance rises by the cover. |
| **M4** | Phoenix positions | 3 h | For a mainnet wallet with an open SOL perp, Positions shows side, size, entry and a liquidation price within 0.5% of the Phoenix UI, and Shield prefills from it. |
| **M5** | Markets and stats | 5 h | Markets shows live pool and fair prices and trades both sides. Stats shows non-zero users, trades and volume from indexed events. The hosted keeper recovers from a restart. |
| **M6** | Stretch | 3 h | In order: instant claim (needs S6), a "Prove a touch" button that lets a user submit a late proof themselves, BTC and ETH. Each ships only with its own passing test. |
| **M7** | Submission | 4 h | Every box in Section 11 is ticked. |

### Clock

| When (IST) | Work |
|---|---|
| Sun 6 Dec, 18:30 to 02:00 | M0, then M1 |
| Mon 7 Dec, 08:00 to 10:30 | Finish M1 |
| Mon 7 Dec, 10:30 to 16:30 | M2 |
| Mon 7 Dec, 17:00 to 01:00 | M3, ending with a public URL |
| Tue 8 Dec, 08:00 to 11:00 | M4 |
| Tue 8 Dec, 11:00 to 15:00 | M5. Users are invited from 11:00. |
| Tue 8 Dec, 15:00 to 18:00 | M6 and polish |
| Tue 8 Dec, 18:00 | **Feature freeze** |
| Tue 8 Dec, 18:00 to 22:00 | M7 |
| Tue 8 Dec, 23:30 | **Submit** |

### Tasks only the human can do

- ☐ Register on the hackathon site.
- ☐ Message `@mathis_btc` on Telegram for 20,000 mUSDC and 5 devnet SOL to the keeper wallet (S8).
- ☐ Put the Helius key and the keeper keypair in `.env`.
- ☐ Create the Vercel project and a host for the keeper (Railway or Fly).
- ☐ Find one mainnet wallet with an open Phoenix SOL perp for S5 and M4.
- ☐ From Tuesday 11:00: bring campus users to the URL. Real on-chain users, trades and volume carry the most weight for the pm-AMM bounty.
- ☐ Record the demo video and submit the form.

### Cut lines

When the clock runs behind, cut in this order and record the cut in `docs/SPIKES.md`:

1. All of M6.
2. The rebalancer. Seed each pool at fair price and leave it.
3. Trading on the Market page. Keep the read-only ladder grid.
4. The webhook indexer. Compute stats from program accounts.
5. Week expiries. Keep Day and Demo.
6. Live Phoenix positions. Keep manual positions.

The program invariants, Pyth-proven touches, the shield flow, the public URL and the video stay in every version.

### Working rules for the agent

- One milestone at a time. Commit when its criterion is met.
- When an integration blocks progress for 30 minutes, apply that spike's fallback and log it.
- Ask the human for anything in the human task list; do everything else.

## 10. Testing and demo

Three layers of tests guard the build: unit tests for the maths, program tests for the invariants, and a devnet lifecycle script that proves the whole path.

### Unit tests (`packages/sdk`, vitest)

- **Pricing:** the two test vectors in Section 3. Probability rises with time and volatility and falls with distance. It is 0 at zero time to expiry.
- **Strike selection:** long with L = 136.05 gives K = 136.50 `Below`. Short with L = 163.95 gives K = 163.50 `Above`. A strike within `MIN_DISTANCE` of spot is refused.
- **Expiry selection:** a Day market with less than `MIN_DAY_LEAD` left rolls to the next day. Week picks the next Friday 00:00 UTC with at least `MIN_WEEK_LEAD` left.
- **Quote search:** the binary search returns the smallest `amountIn` whose fee-adjusted output reaches the cover.

### Program tests

Run in LiteSVM or bankrun. Load the pm-AMM program from a devnet dump (`solana program dump`). Write `PriceUpdateV2` accounts directly, owned by the Pyth receiver program, to control price, time and verification level.

| Instruction | Must reject |
|---|---|
| `create_market` | Signer other than the keeper; expiry under 300 s away; strike on the wrong side of spot; stale price |
| `touch` | Wrong feed; `publish_time` before `open_ts`; `publish_time` after `expiry_ts`; call after the grace period; price short of the strike; partial verification; exponent other than −8; a second touch |
| `resolve` | Call before expiry; untouched market inside the grace period; a second resolve |
| `record_shield` | YES balance below the cover; zero cover; market not open |

And must accept: a touch at exactly the strike; a late proof inside the grace period; resolve YES at `expiry_ts + 1` for a touched market.

### Devnet scripts (`scripts/`)

- `lifecycle.ts`: the M1 criterion.
- `quote-roundtrip.ts`: the M2 criterion.
- `seed-demo.ts`: creates a Demo market with a strike 0.2% from spot for recording.

### Demo video (3 minutes)

| Time | Shot | Line |
|---|---|---|
| 0:00 | A price chart with a wick through a liquidation level | "A ten-second wick took the whole margin. Then price came back." |
| 0:20 | Positions page with a live Phoenix position | "Shield reads your position and its liquidation price from Phoenix." |
| 0:40 | Shield sheet, Day and Week tabs | "Protected down to K. The premium is the market's odds of a touch." |
| 1:00 | Buy on a Demo market; cut to the touch; cut to Claim | "Price touched. Anyone can prove it with a signed Pyth price. The cover is back." |
| 1:30 | Explorer: the `touch` transaction and the pm-AMM market | "The program is the market's only authority. No one can set the outcome." |
| 1:55 | Markets grid, then Stats | "Speculators take the other side. These are real devnet users and trades." |
| 2:25 | Closing card | Why the pm-AMM, why Solana, what comes next |

Record the Demo-market segment several times; a strike 0.2% from spot usually touches within ten minutes but not always.

## 11. Submission and pitch

Shield enters the main track and the PREDICT Spark pm-AMM bounty with one submission. The [hackathon page](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) asks one question of every entry: could this be a real product people will use.

### What the judges score

| Track | Criteria |
|---|---|
| **Main track** (judging partners World, Phoenix, Solflare) | A real user and problem; a working end-to-end demo; a clear reason to be on Solana; quality of execution |
| **pm-AMM bounty** | Traction first (on-chain users, trades, volume, fees on the pm-AMM); then why the pm-AMM, narrative, depth of integration, product today, standalone potential |

Bounty eligibility: the pm-AMM is a core part of the product, with working code, a public repo and a short demo. Its HACKATHON.md expects a deployed devnet URL, ideally with burner wallets.

Rules that apply: one submission per team; at least one link (GitHub, live demo or video); edits are allowed until submissions close; open-source components are fine when disclosed.

### Checklist

- ☐ Public GitHub repo.
- ☐ README: one-liner, problem, how it works, architecture, program ID, devnet links, how to run.
- ☐ README states that the whole project was built during the hackathon and lists the open-source components used: pm-AMM (MIT), Phoenix Rise SDK, Pyth SDKs.
- ☐ README section "Why the pm-AMM".
- ☐ README section "Traction": users, trades, volume, fees, with a timestamp and explorer links.
- ☐ README section "Limits": devnet play money; payout at expiry; what the promise excludes; what the keeper does.
- ☐ The submission mentions Helius.
- ☐ Public URL works from a fresh browser with a burner wallet.
- ☐ Hosted keeper is healthy (`GET /health`).
- ☐ Demo video of three minutes or less.
- ☐ Form submitted at the [submit page](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit) by 23:30 IST on Tuesday 8 December; links checked in a private window.

### Pitch

**One line:** Shield is leverage that survives the wick.

**Short description:** Perp traders lose their whole margin to price wicks that last seconds. Shield reads a trader's liquidation price from Phoenix and sells a payout if price touches that level before a deadline. Each shield is a position in an on-chain barrier market, priced by the PREDICT pm-AMM and settled by a signed Pyth price that anyone can submit.

**Why Solana**

- Phoenix positions and liquidation views are readable on-chain.
- The Pyth pull oracle lets any user prove a past price on-chain.
- Premiums of a few dollars only make sense with sub-cent fees.
- The pm-AMM lives here.

**Why the pm-AMM**

- Every barrier market has a fixed expiry, and the pm-AMM tapers liquidity toward expiry by design.
- A trader needs a firm premium the moment a strike is created. An AMM quotes at once; an order book needs a market maker per strike; a parimutuel pool has no price until it closes.
- Outcome tokens are ordinary SPL tokens, so a shield can be sold before expiry and paired for redemption.
- Depth of integration: the Shield program creates markets and resolves them by CPI as their only authority.

**For each judging partner**

| Partner | Angle |
|---|---|
| Phoenix | A reason for cautious traders to use leverage; built on Phoenix's own liquidation view |
| Solflare | A safety control that fits beside in-wallet perps |
| World | A new market type: path-dependent touch markets settled without a human resolver |

**What comes next:** instant payout on touch, an LP vault that receives the creator fees, more assets, a mainnet launch after legal review.

## 12. Risks and open questions

The largest risk to the product is payout timing: the pm-AMM settles only after expiry. The largest risk to the schedule is the toolchain. Each row names what the build does about it.

| Risk | Effect | Handling |
|---|---|---|
| **Payout only at expiry** | A touched Week shield waits days for its cover | Day is the default window. "Sell now" exits early. Instant claim is the first stretch item. |
| **Price-source basis** | Phoenix's mark price and Pyth can differ, so a liquidation may come without a touch | `BASIS_BUFFER` places the strike inside the liquidation price. S5 identifies Phoenix's mark source; widen the buffer if it is not Pyth. |
| **Liquidations not caused by price** | Funding, added size, withdrawn margin and cross-margin losses are not covered | The exclusion line in the sheet; the under-protected warning |
| **Thin pools** | Slippage on larger cover; pool price drifts from fair | `MAX_COVER_SHARE`; rebalancer; the treasury grant in S8 |
| **LP economics** | LPs lose to informed traders, and this pm-AMM pays swap fees to the protocol and the market creator, not to LPs | The treasury is both creator and LP in the MVP. The README says a production version must route creator fees to LPs. |
| **Model mismatch** | The pm-AMM assumes an outcome known at expiry; a barrier can become certain early | Rebalancer; fair price shown beside pool price |
| **Keeper downtime** | A touch goes unsubmitted | Backfill job; 600 s grace; anyone can submit a touch; the "Prove a touch" button in M6 |
| **Toolchain clash** | Anchor and Pyth crate versions may not build together | S1 and its fallbacks |
| **CPI compute limits** | `create_market` or `resolve` may exceed the default budget | S2 measures; raise the compute limit |
| **Connected wallets on devnet** | A wallet set to mainnet may warn or fail to simulate | Burner mode is the default path; the devnet hint |
| **Similar entries** | Other teams are building Pyth-resolved pm-AMM markets and Phoenix risk tools this week | Shield's distinct parts are touch markets and the link to a perp position; lead the pitch with them |
| **Real-money launch** | Selling price protection for money is regulated in most places | Devnet play money only; legal review before any mainnet step |

### Open questions

Each is owned by a spike in Section 6.

- Does Phoenix run on devnet, and which price defines its mark? (S5)
- Can instant claim be funded from the LP's leftover NO tokens? (S6)
- Can the treasury get a larger mUSDC grant? (S8)

## 13. Claude Code kickoff

Three steps start development: put this spec in the repo, add the `CLAUDE.md` below, and paste the first prompt.

### Setup

1. Create an empty repo named `shield` and open it in Claude Code with Opus 5.5 selected.
2. Export this document as Markdown and save it as `docs/SPEC.md`.
3. Create `CLAUDE.md` at the repo root with the text below.
4. Create `.env` with the variables from Section 4 that you already have.

### CLAUDE.md

```text
# Shield

Liquidation protection for perp traders: barrier markets on the PREDICT pm-AMM,
resolved from Pyth prices. Solana devnet. Deadline: Wed 9 Dec 2026, 02:30 IST.

## Spec
docs/SPEC.md is the source of truth. Read sections 1-3 once per session.
Then read only the section for the task in hand:
- program work -> section 5
- any external SDK, or a fact marked as a spike -> section 6
- keeper -> section 7
- web app -> section 8
- what to do next, done criteria, cut lines -> section 9
- tests and demo -> section 10
- README and submission text -> section 11
Constants: section 3 Parameters, mirrored in packages/sdk/src/params.ts.

## Spikes
docs/SPIKES.md records what has been verified. Check it before relying on an
integration detail. Add an entry when a fact is confirmed or a fallback is applied.

## Rules
- One milestone at a time. Commit when its criterion in section 9 is met.
- Every transaction uses the devnet RPC and the devnet mUSDC mint. Mainnet is read-only.
- Secrets live in .env.
- Test first for packages/sdk pricing and for program invariants
  (superpowers:test-driven-development). On a failure use
  superpowers:systematic-debugging. Before calling a milestone done use
  superpowers:verification-before-completion.
- Reply briefly: what changed, what was verified, what is next.

## Commands
(fill in during M0: build, test, deploy, run keeper, run web)
```

### First prompt

```text
Read CLAUDE.md, then docs/SPEC.md sections 1-3 and 9.

Do milestone M0: scaffold the monorepo from section 4, then run spikes S1 to S7
from section 6 and write each result to docs/SPIKES.md. S1, S3 and S5 are
independent, so run them in parallel if you can.

Stop and ask me when you need something from the human task list in section 9.
When M0's criterion is met, give me the spike results in ten lines and wait.
```

### Prompt for each later milestone

```text
M{n-1} is accepted. Do M{n} from docs/SPEC.md section 9. Read section {k} first.
Show me the completion criterion passing before you call it done.
```

### Keeping token use low

- Start a fresh session for each milestone. `docs/SPEC.md`, `docs/SPIKES.md` and the commit history carry the state.
- Let the agent read the spec from disk. Pasting sections into the chat pays for them twice.
- Point the agent at each SDK's own agent docs: `packages/sdk/llms.txt` in the pm-AMM repo and `https://docs.phoenix.trade/llms.txt`.
