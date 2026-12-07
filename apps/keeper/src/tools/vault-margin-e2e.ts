// Devnet end-to-end check of the underwriting vault and of cover paid as margin.
// Two ten-minute SOL markets a few cents either side of spot, so one is very likely touched:
//   a depositor joins a short series, the series funds both pools, a trader buys a shield on each
//   with the payout delegated to a margin account; after the touch the cover lands in the margin
//   account, and after both markets resolve the series settles and the depositor withdraws.
// The hosted keeper does the touching and resolving. Run:
//   pnpm --filter @shield/keeper exec tsx src/tools/vault-margin-e2e.ts
import { writeFileSync } from "node:fs";
import { ComputeBudgetProgram, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createApproveInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { STATUS, TOUCH_GRACE, configPda, marginPda, marginUsdcPda, shieldPda, toE8, vaultPositionPda } from "@shield/sdk";
import { Chain } from "../chain.js";
import { require } from "../env.js";

const { BN } = require("@anchor-lang/core");
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${msg}`);
const SEED = 20;
const DEPOSIT = 30;
const SPEND = 0.5;
// Strike distance from spot. Near spot (the default) a touch is likely, which shows margin delivery but can leave
// the series nothing to fund; E2E_GAP=0.005 usually lets both pools be funded before any touch.
const GAP = Number(process.env.E2E_GAP ?? 0.0007);

async function main() {
  const chain = new Chain();
  const { conn, program, programId, mint, authority, pm } = chain;
  const k = chain.keeper.publicKey;
  const usdcOf = (owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
  const bal = (ata: PublicKey) => conn.getTokenAccountBalance(ata).then((b) => Number(b.value.amount) / 1e6).catch(() => 0);
  const sendAs = (kp: Keypair, ixs: TransactionInstruction[], units = 400_000) =>
    sendAndConfirmTransaction(conn, new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs), [kp], { commitment: "confirmed" });

  const depositor = Keypair.generate();
  const trader = Keypair.generate();
  // Throwaway devnet keys, kept outside the repo so a crash does not strand the deposit.
  if (process.env.E2E_KEYS_FILE) writeFileSync(process.env.E2E_KEYS_FILE, JSON.stringify({ depositor: [...depositor.secretKey], trader: [...trader.secretKey] }));
  for (const w of [depositor, trader]) await chain.send([SystemProgram.transfer({ fromPubkey: k, toPubkey: w.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL })], 50_000);
  await chain.sendUsdc(depositor.publicKey, DEPOSIT, 0);
  await chain.sendUsdc(trader.publicKey, 5, 0);
  log(`depositor ${depositor.publicKey.toBase58()}, trader ${trader.publicKey.toBase58()}`);

  // Market rent comes from the authority PDA; the keeper tops it up the same way before it creates one.
  await chain.ensureSetup(TOUCH_GRACE);
  // Two markets close to spot.
  const spot = (await chain.latestPrice("SOL")).price;
  const expiryTs = Math.ceil((now() + 420) / 300) * 300;
  const markets: { direction: "below" | "above"; strike: number; address: string; pmMarket: string; shield?: PublicKey; cover?: bigint; unwound?: boolean; paid?: boolean; settledNo?: boolean }[] = [];
  for (const direction of ["below", "above"] as const) {
    const strike = Math.round(spot * (direction === "below" ? 1 - GAP : 1 + GAP) * 100) / 100;
    const r = await chain.createAndSeed({ direction, strikeE8: toE8(strike), expiryTs, initialPriceBps: 5000, name: `SOL${direction === "below" ? "<" : ">"}${strike} check`, seedUsdc: SEED });
    markets.push({ direction, strike, address: r.barrier.toBase58(), pmMarket: r.pmMarket.toBase58() });
    log(`market ${direction} ${strike} (spot ${spot}) ${r.barrier.toBase58()}`);
  }

  // A short series: deposits close in 75 seconds.
  const id = 3_000_000_000 + (now() % 100_000_000);
  const closeTs = now() + 50;
  const settleTs = expiryTs + TOUCH_GRACE + 60;
  log(`vault_create ${await chain.vaultCreate(id, closeTs, settleTs)}`);
  const v = chain.vaultKeys(id);
  const vaultAccounts = (owner: PublicKey) => ({ owner, config: configPda(programId), vault: v.vault, vaultAuthority: v.auth, vaultUsdc: v.usdc, ownerUsdc: usdcOf(owner), position: vaultPositionPda(programId, v.vault, owner), tokenProgram: TOKEN_PROGRAM_ID });
  const dep = await program.methods
    .vaultDeposit(new BN(DEPOSIT * 1e6))
    .accountsStrict({ ...vaultAccounts(depositor.publicKey), collateralMint: chain.mint, systemProgram: SystemProgram.programId })
    .instruction();
  log(`vault_deposit ${DEPOSIT} ${await sendAs(depositor, [dep])}`);

  // The trader: a shield on each market, payout delegated to a margin account, in one transaction per market.
  const margin = marginPda(programId, trader.publicKey);
  const marginUsdc = marginUsdcPda(programId, trader.publicKey);
  for (const [i, m] of markets.entries()) {
    const market = new PublicKey(m.pmMarket);
    const barrier = new PublicKey(m.address);
    const pool = (await chain.pool(m.pmMarket))!;
    const cover = BigInt(Math.floor(chain.estimator(pool)(SPEND * 1e6 * 0.98) * 0.97));
    const yesMint: PublicKey = pm.yesMint(market);
    const noMint: PublicKey = pm.noMint(market);
    const yesAta = getAssociatedTokenAddressSync(yesMint, trader.publicKey);
    const shieldId = BigInt(Date.now());
    const shield = shieldPda(programId, barrier, trader.publicKey, shieldId);
    const ixs: TransactionInstruction[] = [
      createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, yesAta, trader.publicKey, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, getAssociatedTokenAddressSync(noMint, trader.publicKey), trader.publicKey, noMint),
      await pm.ix.swap({ signer: trader.publicKey, market, direction: "usdcToYes", amountIn: SPEND * 1e6, minOutput: Number(cover), creatorAuthority: authority }),
      await program.methods.recordShield(new BN(shieldId.toString()), new BN(cover.toString()), new BN(SPEND * 1e6), 0, Array(32).fill(0)).accounts({ owner: trader.publicKey, barrierMarket: barrier, shield, ownerYes: yesAta }).instruction(),
    ];
    if (i === 0)
      ixs.push(
        await program.methods
          .openMargin()
          .accountsStrict({ owner: trader.publicKey, config: configPda(programId), authority, margin, marginUsdc, collateralMint: mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
          .instruction(),
      );
    ixs.push(createApproveInstruction(yesAta, authority, trader.publicKey, cover));
    log(`shield ${m.direction}: cover ${Number(cover) / 1e6} for ${SPEND} ${await sendAs(trader, ixs, 1_400_000)}`);
    Object.assign(m, { shield, cover });
  }

  while (now() < closeTs + 2) await sleep(3000);
  // A market touched in the meantime is no longer open, and the program refuses to fund it.
  for (const m of markets) {
    const sig = await chain.vaultDeploy(id, m, BigInt((DEPOSIT / 2) * 1e6)).catch((e) => `refused: ${/MarketNotOpen/.test(String(e.message ?? e) + JSON.stringify(e.logs ?? e.transactionLogs ?? "")) ? "market is not open" : String(e.message ?? e).slice(0, 200)}`);
    if (sig.startsWith("refused")) m.unwound = true;
    log(`vault_deploy ${DEPOSIT / 2} into ${m.direction}: ${sig}`);
  }
  log(`series idle after deploy: ${await bal(v.usdc)}`);

  // Follow both markets to resolution.
  // Markets the series is not in still need their shield followed to the payout.
  const pending = () => markets.some((m) => !m.unwound || (!m.paid && !m.settledNo));
  while (pending()) {
    await sleep(15_000);
    // A dropped connection only costs one round.
    try {
    for (const m of markets) {
      const b: any = await program.account.barrierMarket.fetch(new PublicKey(m.address));
      const status = STATUS[b.status as number];
      if (!m.paid && (status === "Touched" || status === "ResolvedYes")) {
        const sig = await chain.autoClaim({ shield: m.shield!, owner: trader.publicKey, cover: m.cover! }, m.address, m.pmMarket, status === "Touched").catch((e) => `failed: ${String(e.message ?? e).slice(0, 300)}`);
        if (sig) {
          // The hosted keeper may have paid it first.
          const claimed = (await program.account.shield.fetch(m.shield!).catch(() => null))?.claimed === true;
          m.paid = !sig.startsWith("failed") || claimed;
          if (sig.startsWith("failed") && claimed) {
            log(`${m.direction} ${status} at ${Number(b.touchPriceE8) / 1e8}: already paid by the hosted keeper; margin account holds ${await bal(marginUsdc)}`);
            continue;
          }
          log(`${m.direction} ${status} at ${Number(b.touchPriceE8) / 1e8}: auto_claim ${sig}; margin account holds ${await bal(marginUsdc)}`);
        } else log(`${m.direction} ${status}: treasury short of NO, the claim waits for expiry`);
      }
      if (status === "ResolvedNo") m.settledNo = true;
      if (status.startsWith("Resolved") && !m.unwound) {
        log(`${m.direction} ${status}: vault_unwind ${await chain.vaultUnwind(id, m)}; series holds ${await bal(v.usdc)}`);
        m.unwound = true;
      }
    }
    } catch (e: any) {
      log(`network hiccup, retrying: ${String(e.message ?? e).slice(0, 120)}`);
    }
  }

  while (now() < settleTs + 2) await sleep(5000);
  log(`vault_settle ${await chain.vaultSettle(id)}`);
  const va: any = await program.account.vault.fetch(v.vault);
  log(`series: deployed ${Number(va.totalDeployed) / 1e6}, final assets ${Number(va.finalAssets) / 1e6}, shares ${Number(va.finalShares) / 1e6}`);
  const wd = await program.methods.vaultWithdraw().accountsStrict(vaultAccounts(depositor.publicKey)).instruction();
  log(`vault_withdraw ${await sendAs(depositor, [wd])}; depositor holds ${await bal(usdcOf(depositor.publicKey))} (put in ${DEPOSIT})`);

  const held = await bal(marginUsdc);
  if (held > 0) {
    const mw = await program.methods
      .marginWithdraw(new BN(Math.round(held * 1e6)))
      .accountsStrict({ owner: trader.publicKey, config: configPda(programId), authority, margin, marginUsdc, ownerUsdc: usdcOf(trader.publicKey), tokenProgram: TOKEN_PROGRAM_ID })
      .instruction();
    log(`margin_withdraw ${held} ${await sendAs(trader, [mw])}; trader holds ${await bal(usdcOf(trader.publicKey))}`);
  } else log("no touch on either market: nothing was paid into the margin account");
  const m: any = await program.account.marginAccount.fetch(margin);
  log(`margin restored in total: ${Number(m.restoredTotal) / 1e6}`);

  // Hand the test wallets' SOL back to the treasury.
  for (const w of [depositor, trader]) {
    const lamports = (await conn.getBalance(w.publicKey)) - 10_000;
    if (lamports > 0) await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: w.publicKey, toPubkey: k, lamports })), [w]).catch(() => undefined);
  }
  log("done");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
