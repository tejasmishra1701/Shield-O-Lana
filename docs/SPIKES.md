# Spikes

One entry per spike from SPEC Section 6: question, result, date. Add an entry
when a fact is confirmed or a fallback is applied.

## Toolchain (M0 setup) — 2026-12-06

- Solana/Anchor run in WSL Ubuntu 24.04: solana-cli **4.5.0-rc.1** (Agave, matches devnet), anchor-cli 1.1.2 (avm), Rust 1.95, platform-tools v1.57.
- TypeScript runs on Windows: Node 22.23, pnpm 10.34.9. `target/` is a symlink into WSL (`~/shield-target`) so cargo builds avoid the slow /mnt/d filesystem; Windows cannot follow it, so copy the IDL out after a build.
- Keeper wallet (also treasury): `4p5cyZbcyMTJTdivU3bTDRJvRKkXWDN89Hn7tDuiTNow`, key at WSL `~/.config/solana/shield-keeper.json`.
- Shield program id: `8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ` (keypair backed up at WSL `~/.config/solana/shield-program.json`).
- RPC: Helius devnet/mainnet URLs in `.env`; the Solana CLI config points at the Helius devnet URL.
- Devnet RPC faucet is closed ("Request test SOL at https://faucet.solana.com"); devnet SOL comes from faucet.solana.com (GitHub sign-in, human task).

## Devnet deploys need SBPF v3 — 2026-12-06

- Devnet (Agave 4.5.0-rc.1) has **SIMD-0500 "Disable deployment of SBPF v0, v1 and v2 programs"** active (epoch 1224) and SBPF v3 enabled. Existing v0 programs (pm-AMM, Pyth receiver) still execute; new deploys must be v3. solana-cli 3.1 cannot see these features; 4.4.2 cannot parse v3 ELF headers.
- Working recipe:
  1. `cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/shield/Cargo.toml --sbf-out-dir target/deploy` (`anchor build -- --arch v3` fails: anchor passes its own `--tools-version`, and the rustup `solana` toolchain still points at v1.52 without a v3 sysroot).
  2. `anchor idl build -p shield -o target/idl/shield.json`, then copy it to `packages/sdk/src/idl/`.
  3. `solana program deploy target/deploy/shield.so --program-id target/deploy/shield-keypair.json` with solana-cli 4.5.0-rc.1.
- First deploy: slot 530115548, tx `5VkjbgTKwsA2sJ2xKjDtfSZGy5BEQANLxXihBpKyifREzHgL8vvJpLwWSKupsuuddvyggb49dKQYqHxuwATKYa9X`; 122 KB, 0.315 SOL rent.
- platform-tools downloads hit GitHub API rate limits; download the release tarball directly into `~/.cache/solana/vX.YY/platform-tools/`.
- Mainnet still runs older Agave; this recipe is for devnet only.
- The 4.5.0-rc.1 release ships no `cargo-build-sbf`; `~/.cargo/bin/cargo-build-sbf` is a symlink to the 4.4.2 release's binary (default platform-tools v1.57).
- If deploy says "sbpf_version … not enabled", check `solana --version`: `active_release` had silently reverted to 3.1.10. Fix: `ln -sfn ~/.local/share/solana/install/releases/4.5.0-rc.1/solana-release ~/.local/share/solana/install/active_release`.
- `anchor idl build` needs anchor-spl features `["token", "token_2022"]`: its idl-build impls reference `token_interface`, which `token` alone compiles out.
- M1 upgrade deploy: tx `4tSyREu49CfQWTwgmyTZnQpMiQiqRDwf7U3cgJ9g4C78zD4ZfrjdGSMh9a6Y5reehXruJaZdWAKRYUsW2NAQ3cJX`.

## pm-AMM source of truth — 2026-12-06

- Official SDK `@pm-amm/sdk@0.2.0` bundles the IDL for `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (34 instructions). Copied to `idls/pm_amm.json` for `declare_program!`.
- github.com/Mattdgn/pm-amm (main) is an older version with a different program id and only 11 instructions; do not use its IDL.
- SDK peer deps: `@anchor-lang/core ^1.0.1`, `@solana/web3.js ^1.98.4`, `@solana/spl-token ^0.4.14`.
- `initialize_market`: `authority` is **writable + signer** and pays rent (market, two mints, vault, two Metaplex metadata accounts). Our Authority PDA must hold SOL and sign via `invoke_signed`.
- `resolve_market`: accounts `signer` (signer) + `market` (writable) only.
- `swap` accounts include `dao_usdc` and `creator_usdc` (fee split 50/50; creator = market.authority).
- **Pool state is I80F48.** `reserveYes`, `reserveNo` and `lZero` are fixed-point (value x 2^48) in raw 6-dp units; decode all three with `i80f48ToNumber`. `Number(reserveYes)` is off by 2^48.
- **Quote against the accrued pool, not the stored one.** `swap` first runs `accrue_first` (anchor/programs/pm_amm/src/accrual.rs in sparkfun-labs/pm-amm): price = Phi((y-x)/lEff(lastAccrualTs)), then reserves are rebuilt at that price for lEff(now), i.e. scaled by sqrt((T-now)/(T-lastAccrualTs)). Using stored reserves with lEff(now) over-promises output and the buy fails `SlippageExceeded` (6007 = output < min_output; 6005 InsufficientOutput = output 0). `apps/keeper/src/pool.ts` models this and quotes 20 s ahead. Verified: quote for 2 YES -> 2.000109 YES delivered.
- Current pm-AMM source: github.com/sparkfun-labs/pm-amm, program under `anchor/programs/pm_amm/`.

## S1 — Anchor/Solana versions; Pyth SDK builds beside them

- pm-AMM: Anchor 1.0.x (repo Anchor.toml: anchor 1.0.1, solana 3.0.14; SDK peer `@anchor-lang/core ^1.0.1`).
- `pyth-solana-receiver-sdk 2.0.0` requires `anchor-lang ^1.0.2`.
- Decision: pin anchor-cli 1.1.2 and `anchor-lang = "=1.1.2"`. The pm-AMM is reached through `declare_program!` from its IDL, not a crate dependency, so its exact Anchor version does not constrain ours.
- Result: PASS — 2026-12-06. `anchor build` succeeds with `anchor-lang =1.1.2`, `pyth-solana-receiver-sdk 2.0.0` and `declare_program!(pm_amm)` from `idls/pm_amm.json`; `shield.so` is 92 KB (deploy rent ≈ 0.24 SOL, plus a same-size buffer during deploy).
- First build downloads platform-tools v1.52 (~1.6 GB). If it times out, run `cargo-build-sbf --install-only` first. Clean build ≈ 7 min.
- After each build, copy `target/idl/shield.json` to `packages/sdk/src/idl/shield.json` (Windows cannot follow the `target` symlink).

## S2 — pm-AMM lifecycle with a PDA authority; CPI compute cost — PASS — 2026-12-06

Script `scripts/spike-s2-lifecycle.ts`, market `FXeyooJBzzdWWse5rLmZqtaXuSjv8cbaDRVZvkgUFUxk`, Authority PDA `3dQjWbqEmhpDueBrbd4Mh6mNFq76171yYgiPiT4WB1Tk` (seeds `["authority"]`).

| Step | Result | CU |
|---|---|---|
| `shield.create_market` CPI → pm-AMM `initialize_market` + treasury `deposit_liquidity` 20 mUSDC, **one tx** | ok, `market.authority == PDA` | 884,489 total (create alone ≈ 132–139k, deposit ≈ 720k) |
| Second wallet `swap` UsdcToYes 0.2 mUSDC (SDK `send.swap`) | 3.011309 YES | 678,903 |
| `shield.resolve` CPI → `resolve_market(Yes)` after `end_ts` | ok | 19,439 |
| `claim_winnings` | +3.011309 mUSDC for 3.011309 YES (1 per share) | 19,964 |

- The PDA pays pm-AMM rent: **0.02709 SOL per market**. Fund the Authority PDA with SOL; it is system-owned and can pay via `invoke_signed`.
- Creator half of the 2% fee lands in the PDA-owned mUSDC ATA (0.002 on a 0.2 buy); the SDK creates that ATA (`allowOwnerOffCurve`). `sweep_fees` moves it.
- **Gotcha: create and first deposit must be in the same transaction.** When `deposit_liquidity` comes in a later transaction, every buy fails with `InsufficientVault` (6015, `swap.rs:227`) — reproduced with both a keeper authority and the PDA authority (`scripts/spike-s2-swapprobe2.ts`); the SDK's own `send.createMarket` bundles them and works. Root cause in the pm-AMM unknown (deployed program is newer than the public source).
- Compute: create+deposit 884k fits under 1.4M; keeper must request 1.4M CU.
- Spike debris: 4 markets from the failed attempts hold 20 mUSDC each (unswappable); recover with resolve + `claim_lp_residuals` if needed.

## S3 — Pyth posts on devnet

- Devnet program accounts exist and are executable: receiver `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`, wormhole `HDwcJBJXjL9FpJ7UBsYBtaDjsBUhuLCUYoz3zr8SWWaQ`.
- **New blocker:** `https://hermes.pyth.network` returns `401 unauthorized` for `/v2/updates/price/latest` and `/v2/updates/price/{publish_time}` without a key (Pyth change dated 2026-08-26 in several public PRs). Key goes in `Authorization: Bearer <key>`; `@pythnetwork/hermes-client` 2.1.0 accepts `{ headers }`. Free key source: Pyth Terminal account at app.pyth.com (unconfirmed that it covers Hermes historical updates). `scripts/lib/env.ts` `hermes()` sends `PYTH_API_KEY` when set.
- Free Pyth Terminal API key works: Hermes returns 200 for latest and historical (`/v2/updates/price/{t}`) with `Authorization: Bearer <PYTH_API_KEY>`.
- **PASS — 2026-12-06.** `scripts/spike-s3-pyth.ts` posted a latest and a 10-minute-old SOL/USD update via `addPostPriceUpdates` (non-atomic) and `shield.spike_log_price` read both on-chain:
  - latest: price 6119585503, conf 2751097, expo −8, publish_time 1796563153, level Full — tx `chsQdAGvqQcWSoEXecQce2EJs7y1TFw4E2adkuUP8qu84Zoiu9kmt6EQKGtzRD8nM8AeEeWyT1HjHYUirFhB1By`
  - 10-min-old: price 6151612227, expo −8, publish_time 1796562560, level Full — tx `5xr45PXPzpz1QMy6PcqK5jZxc1Pq59kEvW8XL4gqn1MtrMRuBUZ5xTFUnM45ZASyMaQLJF8ZbRQX91ArhRh78uKi`
  - Feed id bytes = `ef0d8b6f…c280b56d`, matching SPEC. Receiver program id on devnet = `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`.
- Posting takes 2 transactions per update (VAA + update/consumer); `closeUpdateAccounts: true` recovers rent.
- JS gotcha: the Pyth receiver pulls `@coral-xyz/anchor@0.29` → old `@solana/web3.js`; root `package.json` pins `pnpm.overrides["@solana/web3.js"] = "^1.98.4"`. Scripts must `process.exit()` at the end (open websockets keep Node alive).

## S4 — swap + record_shield in one transaction? — DECIDED: one transaction — 2026-12-06

- Measured swap UsdcToYes: 491k–679k CU (higher at low prices; 679k at 5%). Plus ATA creation ≈ 30k for first-time buyers.
- `record_shield` is a small Anchor init (est. < 30k CU). Total < 800k, well inside the 1.4M per-tx limit. Decision: **one transaction** (compute-budget 1.4M, ATA creates, swap, record_shield). Re-measure once record_shield exists (M1).

## S5 — Phoenix reads — PASS — 2026-12-06

- `client.api.traders().getTraderStateSnapshot(wallet)` returns all subaccounts with `basePositionLots` and `entryPriceUsd`.
- `client.rpc.hawkeye.viewLiquidationPrice({ authority, traderPdaIndex: 0, traderSubaccountIndex, symbol })` returns `liquidationPriceTicks`, `markPriceTicks`, `status: "found"`.
- Subaccount 0 = cross; 1+ = isolated (one position each). Query each subaccount listed in the snapshot.
- SOL units: tickSize 100, baseLotsDecimals 2, quote lot $0.000001 → `USD = ticks × tickSize × 10^baseLotsDecimals / 1e6` (1 tick = $0.01); size SOL = lots / 100. SDK helper `ticksToUsdWithMarketParams`.
- Phoenix has no devnet (llms-full.txt never mentions devnet/testnet). Mainnet read-only, as planned.
- Mark price = median of (spot oracle + smoothed basis, Phoenix book median of bid/ask/last, weighted median of external perp prices). Not Pyth. BASIS_BUFFER 0.25% is unmeasured against Pyth; revisit once Hermes access works.
- Evidence: 4 mainnet positions; Hawkeye liquidation price equals Phoenix API `margin.positions.SOL.liquidationPrice` (0.000% diff), re-run 2026-12-06 on `3ctHNWw9NtU2Vwnx2fAhLpcgHHqjEV4nY9BQvxSrtuFr` (short 374.59 SOL, liq 149.86 both). Compared against Phoenix's API, not its web UI.
- `@ellipsis-labs/rise` 0.13.0 is ESM-only; static import works from the CJS scripts package under tsx on Node 22.
- Finding wallets: no leaderboard endpoint; resolve signers of `/v1/trades/SOL/fills` transactions. Script: `scripts/spike-s5-phoenix.ts <wallet> [SYMBOL]`.
- Note: SOL trades near $62 today, not the $150 in SPEC's worked example; test vectors stay as written.

## S6 — LP holdings after a 5% first deposit — 2026-12-06

- First deposit of 20 mUSDC at `initial_price_bps = 500`: LpPosition shares 5.63e21 (Q64.64 = 20e6), `collateral_deposited` 20e6; reserves YES ≈ 20, NO ≈ 0.25 (Q64.64 → /2^48 for raw 6-dp units). Wallet receives no tokens at deposit; the market records `unclaimed_excess_no` ≈ 19.75.
- `claim_lp_residuals` works **before expiry**: paid 19.756 NO (+0.44 YES after one small trade). After resolve it paid the LP's YES share (wallet YES 17.18 total, NO 20.20).
- So the treasury holds ≈ (seed − pool NO) NO tokens per low-price market immediately. **Instant claim (M6) is fundable:** after a touch, NO is worthless; the treasury can give the trader 1 NO per YES and the trader calls `redeem_pair`. Capacity ≈ the treasury's NO from residuals. M6 stays in.

## S7 — Helius webhook on devnet

- **PASS — 2026-12-06.** Webhook `647e008a-82f5-4d95-b08c-fba85de6b29f` (type `rawDevnet`, accountAddresses = [Shield program], created via `POST https://api.helius.xyz/v0/webhooks`; the `api-devnet` host returns 404) delivered the deploy tx and both S3 txs to a webhook.site inbox within seconds of confirmation. Payload = array of raw transactions (`transaction.signatures`, `slot`, `meta`).
- Before M5: repoint the webhook URL to the hosted keeper's `/webhooks/helius` (PUT `/v0/webhooks/{id}`).

## S8 — treasury mUSDC

- No paid outreach (zero budget; Telegram messaging costs money). Fallback applied: `SEED_USDC = 50`; claim the pm-AMM faucet (1,000 mUSDC per wallet per hour).
- Faucet now returns `{"error":"The faucet hit its daily cap — try again in 5 h"}` (global daily cap, 2026-12-06 13:3x UTC). Keeper holds **800 mUSDC** after spikes (1,000 claimed; ~200 spent/locked in spike markets) and 9.03 SOL.
- Criterion (≥ 2,000 mUSDC) **NOT MET**. Enough for the core ladder at SEED_USDC 50 (10 markets = 500). Claim again when the cap resets; the web app's burner wallets claim their own mUSDC.
- **Design risk found with S2:** a market seeded with S mUSDC at a low price holds a YES reserve of only ≈ S, so cover per market is ≈ MAX_COVER_SHARE × S (12.5 at S = 50). Default cover = margin (e.g. 100) will not fit. Options for M2/M3: smaller default cover in the demo, larger seed for markets the demo uses, or lower MAX_COVER_SHARE checks with a clear "max cover" in the sheet.

## Decisions

- 2026-12-06 — **Small demo covers.** Keep SEED_USDC = 50. Cover per market is capped near MAX_COVER_SHARE × the pool's YES reserve (≈ 12 mUSDC at a 50 mUSDC seed and a low price). The Shield sheet shows "Max cover" and clamps the cover selector to it; demo positions use small margins (≈ 10 mUSDC). Revisit if the treasury grows.
- 2026-12-06 — **Demo windows use a finer grid and a cheaper seed** (Demo only; Day/Week follow SPEC Section 3 unchanged). `DEMO_STRIKE_STEP` = 0.01 (SOL) and `DEMO_MIN_DISTANCE` = 0.05%, because a 10-minute market at a 0.50 step and 1% distance is almost never touched on camera. Demo pools seed at min(fair, 50%): a near-spot Demo market is ~90% fair, and at that price the pool holds ~1 YES, so MAX_COVER_SHARE would cap cover at ~0.3 mUSDC. Play money, so the subsidy is acceptable.
- 2026-12-06 — **Cut for now: rebalancer and backfill jobs** (cut line 2 for the rebalancer). Pools are seeded at fair price. The watcher polls Hermes every second; a wick shorter than that can be missed until backfill lands (M5 if time allows).
- 2026-12-06 — **Seed recycling.** After `resolve`, the resolver calls `withdraw_liquidity` (if shares remain), `claim_lp_residuals` and `claim_winnings` for the treasury, so Day markets do not drain 350 mUSDC a day.

## M1 lifecycle on devnet — PASS 2026-12-06

- `scripts/lifecycle.ts` (spot $60.56, near K $60.50, far K $48.45, Demo expiry 10 min, grace 600 s):
  - create + seed 20 mUSDC in one tx: near 568k CU (`3fHByeMJ…`), far 995k CU (`5kVyuo41…`). The far create sits near 1M CU, so `withPostedPrice` now sets 1.3M.
  - buy 0.5 mUSDC YES + `record_shield` in one tx: near 0.972 YES at 513k CU, far 9.949 YES at 759k CU.
  - touch near at $60.4991 with a posted, fully verified Pyth update (`mUAqAYH6…`).
  - resolve: near ResolvedYes at expiry (`3ttZfA4Y…`), far ResolvedNo after grace (`BStso9vG…`).
  - claim + `mark_claimed`: +0.972417 mUSDC for 0.972417 YES, so 1 mUSDC per share (`4gu8sfNC…`).
- First attempt failed by design: a cover of 1 mUSDC on a 0.5 mUSDC buy at a YES price of 0.5 returned only 0.97 YES, and `record_shield` rejected it with InsufficientYes. Cover must come from the actual swap output; M2's quote search does this. The script uses 0.45.
- Invariant tests: 26/26 pass in LiteSVM (`cargo test --test invariants`).

## M2 SDK and keeper — PASS 2026-12-06

- SDK unit tests: 30/30 (pricing vectors 0.0255 and 0.413, strike, expiry, Demo grid, quote search, PDAs). Keeper: 2/2 (pool decoding, accrual re-projection).
- Keeper ran with no manual step and created the core ladder: Day 12-07 below 59.5/58/56.5/55 and above 63/64.5/67.5; Week 12-11 below 55/52/49. Each pool was seeded at fair price (sigma 1.43 from 168 Phoenix 1h candles x 1.2).
- Near-spot Demo market `Bg3VkdvcwudpKQ98UU4FC3NdRiwtYRK8nHiKy9due2wS` (below 61.35, created through `POST /markets/ensure`): the watcher touched it at 61.3474 (`5Sf8ZpbA…`), and the resolver resolved it YES at expiry (`2GdHKr4y…`) and recycled the treasury LP (`4Gv6fxu8…`).
- `GET /quote` execution (`scripts/m2-check.ts`): quote for 2 YES -> amountIn 1.026993 mUSDC -> 2.000109 YES received (floor 1.98). Tx `5keynnDx…`.
- In the same run, the market the script bought (below 61.29) was not touched: SOL rose to 61.77. The resolver correctly resolved it NO after grace (`3MCP5zXL…`). The script's final "resolved YES" line depends on price, so it reported FAIL for that market. The touch criterion is met by the 61.35 market above.
- The resolver also cleared the leftover M1 debris (two untouched markets resolved NO and recycled).

## M3 web app and hosting — PASS 2026-12-07

- Keeper on Render (free web service from `render.yaml`): https://shield-keeper.onrender.com. `/health` reports all three jobs ok and sigma 1.437 from 168 Phoenix 1h candles; the first `/health` after a cold start shows the 0.8 fallback until the first fetch lands. cron-job.org GETs `/health` every 10 minutes to keep the free instance awake. The local keeper is stopped (one keeper only).
- Web app on Vercel (root `apps/web`): https://shield-o-lana.vercel.app.
  - `packages/sdk/dist` is git-ignored, so the web `build` script runs `pnpm --filter @shield/sdk build` first.
  - **Vercel functions do not allow `require()` of ES modules**, even on Node 26: `rpc-websockets@9` (under `@solana/web3.js`) does `require('uuid')` and `uuid@14` is ESM-only, so every API route returned 500. Fallback applied: root pnpm override `"rpc-websockets>uuid": "^11.1.0"` (uuid 11 still ships CJS and `v1`). Reproduced and verified locally with `node --no-experimental-require-module`. `apps/web` also pins `engines.node` to `22.x`.
- Public URL, fresh burner, UI only: faucet (pm-AMM faucet, 1000 mUSDC) -> demo position -> create Demo market through the hosted keeper -> buy 10 YES cover for 5.27 mUSDC (`z2EyoRqK…`) -> My Shields shows Active. The hosted watcher touched the market at 61.5210 (strike 61.54) and the resolver resolved it YES at expiry. Claim from the UI (`51QM2tnp…`): balance 994.73 -> 1004.74 mUSDC, +10.00 for 10.0046 YES.

## M4 Phoenix positions — PASS 2026-12-07

- Keeper `GET /positions?wallet=` reads the trader snapshot through the Rise SDK and asks Hawkeye for each SOL position's liquidation price (about 2.7 s per wallet, cached 15 s); the API's own figure is the fallback. Only SOL is looked up: market-maker wallets hold dozens of markets and one simulation each exhausts the free RPC. The web route `/api/positions` proxies the keeper, so Vercel needs no mainnet key.
- Public URL, Watch address `Gotk7LFnfYmSpEUei9MD5Yoi6tpnSA5F3vqhvN8QKGZ3`: long 268.78 SOL, entry 61.63, collateral 11,804.41, liquidation 18.08 (Hawkeye) against 18.07 from Phoenix's API, a 0.06% difference. Shield prefills from it (cover = subaccount collateral, clamped by the pool).
- Compared against Phoenix's API, not its web UI (another wallet's UI is not visible).
- Not built: the Connected wallet mode (wallet-adapter). Watch address covers reading any wallet; signing stays with the devnet burner.
- `scripts/find-phoenix-wallet.ts [maxDistancePct] [fills]` finds wallets with an open SOL perp from recent fills. Most recent fills come from a handful of bots with tiny positions.

## M5 markets and stats — PASS 2026-12-07

- **Trades both sides.** `TradeSheet` on the Markets page buys NO or YES and sells either back; quotes come from keeper `GET /swap-quote` (SDK `quoteSell` for sells, 2% fee off the USDC leg, 1% slippage floor) and the web route re-quotes before it builds the swap. Checked on devnet from the local build against the hosted keeper, burner `jpPr…vpYh`: bought 6.24 NO on the Day `below 58.00` market for 5.00 mUSDC (`5nRH9c7Q…`), sold 3.12 NO back for the quoted 2.43 mUSDC (`3WDx8m2i…`). Balance 1000.00 -> 995.00 -> 997.43.
- **Sell-back for shields** (beyond the spec): My Shields has a Sell button; a Demo shield bought for 5.27 mUSDC sold back for 5.06 (`5o8TUDZ6…`), and the row shows "Sold". The recorded cover is the swap's guaranteed minimum (9.90), the YES actually held was 10.00.
- **Stats from the chain.** The market accounts carry no volume field, so the keeper's indexer walks `getSignaturesForAddress` for each pm-AMM market, keeps successful `Swap` transactions not signed by the keeper or the Authority PDA, and reads the USDC leg from the signer's token balance change. `/stats` showed 5 users, 7 trades, 20.00 mUSDC volume, with the trades above listed within 90 s.
- **Restart recovery.** Each push redeploys the Render keeper. After the restart `/stats` returned the same figures rebuilt from the chain (first pass about 40 s, later passes only new signatures), and the watcher, resolver and ladder heartbeats were ok. Nothing is stored on disk.
- Buying YES through `TradeSheet`: 1.00 mUSDC -> 8.97 YES on the Day `below 56.50` market (`5ihfhM8q…`); both holdings appear under Your trades with a Sell button.
- Not checked yet: `claim-market` for a NO or YES holding after resolution (those markets resolve at 00:00 UTC on 2026-12-07).

## M6 Prove a touch — PASS 2026-12-07 (instant claim, BTC and ETH not built)

- `touch` was already permissionless on-chain. New: keeper `POST /prove {market, owner}` finds a signed Pyth price inside the market's window that reaches the strike and returns the post-and-touch transactions built for the caller's wallet (2 versioned transactions; the keeper signs nothing). The web button is on My Shields and on expired Open markets.
- Search: latest price first; otherwise Phoenix 1m candles (1h first for windows over 20 h) pick the deepest minutes within 0.15% of the strike, and Hermes is asked for those timestamps one at a time (6 s steps, at most 20). Checked on real history: a price from 10 minutes earlier was found in one probe.
- **Hermes rate limit:** 6 parallel history requests on the free key returned 429 for every call, and the hosted watcher shares that key. Probes are sequential with a 300 ms pause, and stop after 3 failures in a row.
- **Backfill:** during the 600 s grace period the resolver runs the same search once per untouched market and submits the touch itself.
- While a user holds a proof to sign, the watcher leaves that market alone for 25 s (one hold per market) so the treasury does not pay for a duplicate.
- Test `apps/keeper/e2e/prove-touch.ts` (devnet): creates a market proven with a 40-second-old price so the latest price already crosses the strike, then a fresh wallet signs and sends the proof. PASS against the hosted keeper (`FtTDAAEA…`, touched_by `9dXW5kFp…`, touch 61.6893 through strike 61.70) and PASS again through the web routes `/api/tx/prove` and `/api/send` (`4rF9uFNZ…`, touched_by `EfqE6hrv…`). Unit tests: `apps/keeper/test/proof.test.ts`.

## Beyond the spec — 2026-12-07

- **Replay ("Would Shield have paid?")**: SDK `replay()` opens a position at each UTC day's first price for the last 7 complete days, prices a Day shield at the fair touch probability from the prior 7 days plus the 2% pool fee, and reads touches, liquidations and wicks from hourly Phoenix mark-price candles (15 days, 336+ bars with `limit: 400`). A model, labelled as such on the page. Week to 2026-12-05, 10x long, 100 margin: liquidated 2 of 7 days (1 wick), shields cost 47.02 and paid 200.00. 20x long: liquidated 3 of 7, cost 311.30, paid 300.00.
- `https://benchmarks.pyth.network/v1/shims/tradingview/history` returned 404, so candles come from Phoenix (already used for sigma).
- **Landing section and share links**: a first visit (no saved positions) shows a hero with the live price rail and the week's replay figures. `/?side=long&liq=58.2&lev=20&margin=25` opens the shield sheet for that position; each position row has a copy-link button. The sheet starts on Day unless liquidation is within 1.2% of spot (then Demo).
- `.claude/launch.json` has `web-hosted-keeper`: the local web app against the hosted keeper, so only one keeper runs.

## Product build — 2026-12-07

- **Instant claim, in the app — PASS.** Demo shield at strike 61.94 (guest wallet `jpPr…vpYh`, premium 5.27). The watcher touched the market at 61.94 with about 7 minutes left; My Shields showed "Claim 10.00 USDC now", and one click paid 10.00 mUSDC before expiry (`4vFy4UJC…`). The row then reads Claimed. A first attempt at strike 62.05 was touched before the shield could be bought: a strike 5 cents from spot does not survive the 20 s it takes to create the market.
- A shield strike is the liquidation price plus the 0.25% basis buffer, rounded toward spot. A liquidation price closer than about 0.3% to spot is therefore "too close" even in Demo.
- **Wallet Standard connect.** Any Wallet Standard wallet the browser exposes (Phantom, Solflare, Backpack) appears in the wallet menu; signing uses `solana:signTransaction` on `solana:devnet`. Checked with a mock Wallet Standard wallet on localhost (`?mockWallet=1`): connect, buy NO for 5.00 (1000.00 -> 995.00), disconnect back to the guest wallet. **Not checked with a real Phantom or Solflare extension.**
- **Rebalancer — live.** Every 5 minutes the keeper compares each Open pool (more than 1 h to expiry) with the fair price and, outside the band (2 points or 25% of fair), buys the cheap side. Caps: 10 mUSDC a market and 30 in total per hour, never below a treasury floor of 120, and only when the shares bought are worth more at fair than the spend (at the extremes the 2% fee is larger than the gap; `clipPays`). First run on the hosted keeper: 4 trades, 30.00 spent; Day `below 59.50` moved from 53.6% to 43.3% against a fair 15.8%, `below 56.50` from 14.7% to 6.2%. The caps are held in memory, so a keeper restart starts a new hour. `apps/keeper/e2e/rebalance-dry.ts` prints what it would trade without sending.
- Pools drift because nothing trades them: a market seeded at fair in the morning was 3x fair by the evening as the odds decayed. The rebalancer is what keeps premiums honest.
- **Empty pools.** Four Open markets had their liquidity withdrawn in earlier tests (`lZero` 0). `/markets` now carries `tradable`, and the Markets page labels them "No liquidity" with no Trade button.
- **Treasury refill.** The treasury fell to 57 mUSDC (seeds, rebalancing, demo markets). The pm-AMM faucet gave 1,000 to the treasury wallet in one call; a keeper job now claims it whenever the treasury holds under 500 (checked every 20 minutes; the faucet allows one claim per wallet per hour and has a daily cap).
- **Open liquidity (Earn) — PASS.** `scripts/spike-lp-second.ts`: a fresh wallet deposited 5 mUSDC into the live Week `below 52.00` pool (`4sKod2CP…`, 970k CU: request 1.4M), a swap after it worked (no `InsufficientVault`, unlike a late *first* deposit in S2), and `claim_lp_residuals` + `withdraw_liquidity` + `redeem_pair` returned 4.90 mUSDC and 0.14 NO after a 0.5 YES buy had gone against it.
- LP accounting: `LpPosition.shares` and `Market.cum_*_per_share` are both scaled by 2^48. A position owns `shares / total_lp_shares` of the accrued reserves, plus `excess_yes/no`, plus `(cum - checkpoint) * shares >> 96` of residuals not yet checkpointed (SDK `lpEstimate`; checked against a resolved market where the sole LP was owed exactly the 10.540636 YES distributed).
- A deposit mints equal YES and NO, so a new position pays back about the deposit whichever way the market ends. It only takes on risk as the pool sells shields: premiums if there is no touch, the cover if there is.
- In the app: the Earn page lists pools open for deposits (Open, tradable, more than 1 h left) and the wallet's positions with worth now, if touched and if not touched. From the guest wallet: deposited 20.00 into Week `below 52.00` (`2BDrhqY1…`), the row showed 29.5% of the pool and 20.00 / 20.00 / 20.00, then Withdraw returned it in two transactions (withdraw, then redeem pairs). Wallet 995.69 before and after.
- The swap fee does not go to LPs: pm-AMM splits it between its DAO and the market creator (Shield's Authority PDA). LPs earn from the pool's own trading, not from fees.
- **BTC and ETH — PASS.** The program was already keyed by Pyth feed id, so nothing on-chain changed. Pyth serves all three feeds in one Hermes request (expo -8 for each), and the signed data then covers every feed, so the watcher reads prices from the combined request and asks for the one feed's update (`priceAt(publishTime, asset)`) only when a market is crossed. Phoenix has BTC and ETH candles (168 hourly bars), so volatility, replay and late proofs work per asset. Ladders: SOL keeps the core ladder; BTC and ETH get 3 Day and 2 Week strikes, anything else is created from a quote. After the deploy the hosted keeper created 5 BTC and 5 ETH markets on its own. From the local build: a share link `/?asset=BTC&side=long&liq=44300&margin=10` opened the sheet at strike 44,500 (250 grid), and a Day shield for 10.00 cover cost 0.98 mUSDC (`1m57tsDz…`); My Shields shows "BTC protected down to $44,500.00".
- Deploy order matters: a keeper that does not know an asset would read a BTC market as SOL (fair price 100%) and its rebalancer would buy it. The asset-aware keeper was deployed before any BTC or ETH market existed. `barrierMarkets()` now drops markets whose feed it does not know.
- `KEEPER_JOBS=off` starts a keeper that serves the API and runs no jobs, for local work beside the hosted keeper.
- Phoenix position reading now covers BTC and ETH as well as SOL (one Hawkeye simulation per asset held). **Not checked against a live BTC or ETH position.**
- My Shields: "Renew" on a finished shield opens the sheet for the same strike again (liquidation price = strike / 1.0025 for a long), and a "Paid to you" total.
- **Browser alerts.** SDK `shieldAlerts` (tested) decides from the wallet's shield rows: touched and unclaimed, in the last fifth of the window (at most 30 minutes before expiry), or expired untouched. Each alert fires once per wallet (`localStorage`), and the first look at a wallet records what already happened without replaying it. The web app polls every 20 s from any page, shows a card in the lower left, and with the bell turned on also raises a browser notification. Checked on localhost: with the stored "expired" entry removed, the card "Shield expired: SOL down to $61.85" appeared. **Not checked: the system notification itself**, which needs the browser's permission prompt to be accepted by a person. Alerts only fire while Shield is open in a tab.
- **Docs page** (`/docs`): what a shield is, strike and expiry rules, pricing, how a touch is decided, payout, what is not covered, trading, liquidity, alerts, devnet addresses.
- **Mobile pass.** At 375 px every page was checked for elements past the right edge: only the wallet row in the top bar overflowed. Now the wallet row wraps, the nav scrolls sideways on one line (also below 1100 px, where seven links no longer fit beside the wallet), and tables scroll inside their card.
- **Hardening.** Not-found and error pages. The rebalancer's caps are in memory, so each restart used to allow another 30 mUSDC within the same hour; the hour a keeper starts in now counts as spent. The treasury refill check runs every 5 minutes instead of 20: when the Day expiry rolled over to the next day, a second full ladder (SOL, BTC, ETH) took the treasury from 612 to 32 mUSDC and the last ETH rungs had to wait for the faucet.
- Capital note: about 39 open markets at 50 mUSDC each. The faucet gives 1,000 per hour per wallet, and seeds come back when markets resolve.

## Vault, margin accounts and auto-claim — 2026-12-07

- **PDA-signed pm-AMM CPIs all work**: `deposit_liquidity`, `claim_lp_residuals`, `claim_winnings` signed by a data-less vault authority PDA, and `redeem_pair` / `claim_winnings` signed by `Authority`. A system-owned PDA with SOL pays the `LpPosition` rent through the CPI. Proven in LiteSVM (43 program tests) and on devnet.
- **A second LP can join after the seed.** The create-and-seed-in-one-transaction rule only concerns the first deposit; `vault_deploy` into a seeded market works in a later transaction.
- **What an underwriter gets back** (LiteSVM, 100 mUSDC beside a 50 mUSDC seed at 3%, one 1 mUSDC YES buyer): untouched 100.67; touched 84.79. `claim_lp_residuals` + `claim_winnings` after resolution return the whole share; no `withdraw_liquidity` needed.
- **`vault_deploy` into a touched market is refused** (`MarketNotOpen`): seen on devnet when a near-spot market was touched in the minute before deposits closed.
- **One transaction fits swap + record_shield + open_margin + SPL approve** (devnet, 1.4M CU limit, legacy transaction).
- **Auto-claim on devnet**: market `CuBPunjx…` touched at 60.83; `auto_claim` tx `22voUbf6RycfgF9dWmPhDEC88TPi38HjewQofxna1SKwQjeonajEah74tJtpZzwQc86Eriw4eB44WHNhN1whaAJ9` paid 0.94324 mUSDC into the owner's margin account before expiry, with the treasury's NO sourced from LP residuals. Through the app: shield on `E9LFz7j4…`, payout tx `5gFCeCyz6Hce5bGqFSSFzR8ZFyxguwmgj329kvjkLmix5ANU9TpPftZ9gQSvStY2uJRUx3saBf4uMwVrLqBpfNig`.
- **Program size**: 523 KB after these instructions (was 267 KB); the program account was extended by 256,000 bytes. Upgrade txs `XHVfdHpg…` and `2LTdKWea…`.
- **`anchor idl build` resets the Solana CLI to 3.1.10** (`active_release`), which then refuses the v3 binary. Build the IDL first, re-link 4.5.0-rc.1, then deploy.
- **Full vault cycle on devnet** (series of 30 mUSDC, 15 deployed into a pool that resolved NO, the other deploy refused because that pool had been touched): `vault_unwind` `4KPk278K…`, `vault_settle` `btG64e9C…`, `vault_withdraw` `56aA4D8x…` returned 29.999999 for 30; `margin_withdraw` `4UGQGdfn…` moved the 0.94324 top-up to the wallet.
- **Vault collateral is pinned** to `["vault_usdc", vault]` (was any token account owned by the vault authority, which let anyone settle a series against an empty one). Upgrade tx `3g7js2Wj…`. `vault_deposit` creates the account if missing, for series opened before the change.
- **Hosted keeper runs the new jobs** (after commit 5763265): it unwound and settled series `3096600814` on the pinned-collateral program, and its margin job paid two touched shields into a margin account before the test script reached them (the script's own `auto_claim` then failed with `AlreadyClaimed`, as it should).
- **Full vault cycle on the pinned program** (2026-12-07 08:45–09:06 UTC, strikes 0.5% from spot, E2E_GAP=0.005): 30 deposited, 15 into each pool (`y5AA61Y4…`, `2QZo41oY…`), both resolved NO, `vault_unwind` ×2, `vault_settle` `r7PzbRbA…`, `vault_withdraw` `4ZGB3SfH…` returned 29.999998 for 30. Near par because the shields were bought before the series joined the pools, so their premiums went to the seed liquidity.
- **Series opened before the pin cannot move** (`3096598655`, `3096599372`, test series only): the keeper skips any series without the `["vault_usdc", vault]` account.
- Scripts: `apps/keeper/src/tools/vault-margin-e2e.ts` (full cycle on two ten-minute markets), `auto-claim-once.ts`, `vault-open-series.ts`.
