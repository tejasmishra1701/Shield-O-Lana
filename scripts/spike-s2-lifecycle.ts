// Spikes S2 + S4 + S6 on devnet.
// S2: full pm-AMM lifecycle with the Shield Authority PDA as market authority
//     (create by CPI, treasury deposit, second wallet swaps to YES, resolve by
//     CPI after expiry, claim). Logs compute units for each step.
// S4: compute units of a swap (decides whether swap + record_shield fit in one tx).
// S6: after a first deposit at a 5% initial price, what the LP holds and whether
//     claim_lp_residuals pays anything.
import * as fs from "fs";
import * as path from "path";
import { AnchorProvider, Program, Wallet, BN } from "@anchor-lang/core";
import {
  ComputeBudgetProgram,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { devnet, keeper, shieldProgramId, pmAmmProgramId, collateralMint } from "./lib/env";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PmAmmClient, METAPLEX_PROGRAM_ID } = require("@pm-amm/sdk");

const conn = devnet();
const payer = keeper();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cu(sig: string): Promise<number | undefined> {
  for (let i = 0; i < 10; i++) {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (tx) return tx.meta?.computeUnitsConsumed ?? undefined;
    await sleep(1000);
  }
}

async function tokenBal(owner: PublicKey, mint: PublicKey): Promise<number> {
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  return conn.getTokenAccountBalance(ata).then((b) => Number(b.value.amount)).catch(() => 0);
}

async function main() {
  const provider = new AnchorProvider(conn, new Wallet(payer), { commitment: "confirmed" });
  const idl = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../packages/sdk/src/idl/shield.json"), "utf8"));
  const shield = new Program(idl, provider);
  const pm = PmAmmClient.fromProvider(provider, pmAmmProgramId(), collateralMint());

  const [authority] = PublicKey.findProgramAddressSync([Buffer.from("authority")], shieldProgramId());
  console.log("authority PDA", authority.toBase58());

  // The Authority PDA pays pm-AMM rent, so give it SOL.
  const authBal = await conn.getBalance(authority);
  if (authBal < 0.1 * LAMPORTS_PER_SOL) {
    const sig = await provider.sendAndConfirm(
      new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: authority, lamports: 0.2 * LAMPORTS_PER_SOL })),
    );
    console.log("funded authority 0.2 SOL", sig);
  }

  // --- create (CPI) ---
  const marketId = BigInt(Date.now());
  const endTs = Math.floor(Date.now() / 1000) + 330;
  const market: PublicKey = pm.marketPda(marketId);
  const yesMint: PublicKey = pm.yesMint(market);
  const noMint: PublicKey = pm.noMint(market);
  const before = await conn.getBalance(authority);
  const usdcBefore = await tokenBal(payer.publicKey, collateralMint());
  // Create (CPI) and the treasury's first deposit MUST share one transaction:
  // a deposit in a later transaction leaves the market rejecting buys with
  // InsufficientVault (probe spike-s2-swapprobe2.ts, both PDA and keeper authority).
  const depositIx = await pm.ix.depositLiquidity({ signer: payer.publicKey, market, amount: 20_000_000 });
  const createSig = await shield.methods
    .spikeCreateMarket(new BN(marketId.toString()), new BN(endTs), "Shield S2 spike", 500)
    .accounts({
      payer: payer.publicKey,
      market,
      collateralMint: collateralMint(),
      yesMint,
      noMint,
      vault: pm.marketVault(market),
      yesMetadata: pm.metadataPda(yesMint),
      noMetadata: pm.metadataPda(noMint),
      tokenMetadataProgram: new PublicKey(METAPLEX_PROGRAM_ID),
      tokenProgram: TOKEN_PROGRAM_ID,
      rent: SYSVAR_RENT_PUBKEY,
    } as any)
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })])
    .postInstructions([depositIx])
    .rpc();
  const rentPaid = (before - (await conn.getBalance(authority))) / LAMPORTS_PER_SOL;
  console.log(`[S2] create_market CPI + deposit 20 mUSDC in one tx  CU=${await cu(createSig)}  authority paid ${rentPaid} SOL  ${createSig}`);
  const m = await pm.fetchMarket(market);
  console.log(`[S2] market.authority == PDA: ${m.authority.equals(authority)}  endTs=${m.endTs.toString()}  initialPriceBps=${m.initialPriceBps}`);
  const lp = await pm.fetchLpPosition(market, payer.publicKey);
  console.log(`[S6] LpPosition shares=${lp?.shares?.toString()} collateralDeposited=${lp?.collateralDeposited?.toString()}`);
  console.log(
    `[S6] treasury after deposit: mUSDC spent=${(usdcBefore - (await tokenBal(payer.publicKey, collateralMint()))) / 1e6}` +
      ` YES=${(await tokenBal(payer.publicKey, yesMint)) / 1e6} NO=${(await tokenBal(payer.publicKey, noMint)) / 1e6}`,
  );
  const m2 = await pm.fetchMarket(market);
  console.log(`[S6] reserves YES=${m2.reserveYes.toString()} NO=${m2.reserveNo.toString()}`);

  // --- second wallet swaps 2 mUSDC -> YES (S4: measure CU) ---
  const trader = Keypair.generate();
  const traderUsdc = getAssociatedTokenAddressSync(collateralMint(), trader.publicKey);
  await provider.sendAndConfirm(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: trader.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, traderUsdc, trader.publicKey, collateralMint()),
      createTransferInstruction(getAssociatedTokenAddressSync(collateralMint(), payer.publicKey), traderUsdc, payer.publicKey, 5_000_000),
    ),
  );
  const traderProvider = new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" });
  const pmTrader = PmAmmClient.fromProvider(traderProvider, pmAmmProgramId(), collateralMint());
  const swapSig = await pmTrader.send.swap(market, "usdcToYes", 200_000, 0);
  const swapCu = await cu(swapSig);
  const traderYes = await tokenBal(trader.publicKey, yesMint);
  console.log(`[S4] swap 0.2 mUSDC->YES  CU=${swapCu}  trader YES=${traderYes / 1e6}  ${swapSig}`);
  console.log(`[S2] creator fee ATA (PDA-owned) balance=${(await tokenBal(authority, collateralMint())) / 1e6} mUSDC`);

  // --- S6: try claim_lp_residuals before expiry ---
  try {
    const s = await pm.send.claimLpResiduals(market);
    console.log(`[S6] claim_lp_residuals ok ${s}  treasury YES=${(await tokenBal(payer.publicKey, yesMint)) / 1e6} NO=${(await tokenBal(payer.publicKey, noMint)) / 1e6}`);
  } catch (e: any) {
    console.log(`[S6] claim_lp_residuals before expiry failed: ${e.message?.split("\n")[0]}`);
  }

  // --- wait for expiry, resolve YES by CPI ---
  const wait = endTs - Math.floor(Date.now() / 1000) + 5;
  console.log(`waiting ${wait}s for expiry...`);
  await sleep(wait * 1000);
  const resSig = await shield.methods
    .spikeResolve(true)
    .accounts({ market } as any)
    .rpc();
  console.log(`[S2] resolve_market CPI ok  CU=${await cu(resSig)}  ${resSig}`);

  // --- claim ---
  const before2 = await tokenBal(trader.publicKey, collateralMint());
  const claimSig = await pmTrader.send.claimWinnings(market);
  const gained = ((await tokenBal(trader.publicKey, collateralMint())) - before2) / 1e6;
  console.log(`[S2] claim_winnings ok  CU=${await cu(claimSig)}  trader +${gained} mUSDC for ${traderYes / 1e6} YES  ${claimSig}`);

  try {
    const s = await pm.send.claimLpResiduals(market);
    console.log(`[S6] claim_lp_residuals after resolve ok ${s}  treasury YES=${(await tokenBal(payer.publicKey, yesMint)) / 1e6} NO=${(await tokenBal(payer.publicKey, noMint)) / 1e6}`);
  } catch (e: any) {
    console.log(`[S6] claim_lp_residuals after resolve failed: ${e.message?.split("\n")[0]}`);
  }
  console.log("market", market.toBase58());
}
main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
