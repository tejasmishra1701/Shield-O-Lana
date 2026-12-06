// Probe 2 for the S2 InsufficientVault failure.
// A: keeper-authority market, initialize and deposit in SEPARATE transactions, trader buys.
// B: Shield-PDA-authority market (CPI), keeper deposits, trader buys; also dumps both markets.
import * as fs from "fs";
import * as path from "path";
import { AnchorProvider, Program, Wallet, BN } from "@anchor-lang/core";
import { ComputeBudgetProgram, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { devnet, keeper, pmAmmProgramId, collateralMint, shieldProgramId } from "./lib/env";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PmAmmClient, METAPLEX_PROGRAM_ID } = require("@pm-amm/sdk");

const show = (m: any) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(m).filter(([k]) => k !== "name").map(([k, v]: [string, any]) => [k, v?.toBase58 ? v.toBase58() : v?.toString?.() ?? v])),
  );

async function main() {
  const conn = devnet();
  const payer = keeper();
  const provider = new AnchorProvider(conn, new Wallet(payer), { commitment: "confirmed" });
  const pm = PmAmmClient.fromProvider(provider, pmAmmProgramId(), collateralMint());
  const idl = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../packages/sdk/src/idl/shield.json"), "utf8"));
  const shield = new Program(idl, provider);

  const trader = Keypair.generate();
  const traderUsdc = getAssociatedTokenAddressSync(collateralMint(), trader.publicKey);
  await provider.sendAndConfirm(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: trader.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, traderUsdc, trader.publicKey, collateralMint()),
      createTransferInstruction(getAssociatedTokenAddressSync(collateralMint(), payer.publicKey), traderUsdc, payer.publicKey, 1_000_000),
    ),
  );
  const pmT = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), pmAmmProgramId(), collateralMint());

  const buy = async (label: string, market: PublicKey) => {
    try {
      const sig = await pmT.send.swap(market, "usdcToYes", 200_000, 0);
      console.log(`  ${label}: buy OK ${sig}`);
    } catch (e: any) {
      const line = (e.logs ?? e.transactionLogs ?? []).find((l: string) => l.includes("Error Code")) ?? e.message?.split("\n")[0];
      console.log(`  ${label}: buy FAIL ${line}`);
    }
  };

  // A
  const idA = BigInt(Date.now());
  const endTs = Math.floor(Date.now() / 1000) + 330;
  const ixA = await pm.ix.initializeMarket({ authority: payer.publicKey, marketId: idA, endTs, name: "probe A", initialPriceBps: 500 });
  await provider.sendAndConfirm(new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ixA));
  const mA: PublicKey = pm.marketPda(idA);
  await pm.send.depositLiquidity(mA, 20);
  console.log("A market", mA.toBase58(), show(await pm.fetchMarket(mA)));
  await buy("A (keeper authority, separate deposit)", mA);

  // B
  const idB = BigInt(Date.now()) + 7n;
  const mB: PublicKey = pm.marketPda(idB);
  const yes: PublicKey = pm.yesMint(mB);
  const no: PublicKey = pm.noMint(mB);
  await shield.methods
    .spikeCreateMarket(new BN(idB.toString()), new BN(endTs), "probe B", 500)
    .accounts({
      payer: payer.publicKey,
      market: mB,
      collateralMint: collateralMint(),
      yesMint: yes,
      noMint: no,
      vault: pm.marketVault(mB),
      yesMetadata: pm.metadataPda(yes),
      noMetadata: pm.metadataPda(no),
      tokenMetadataProgram: new PublicKey(METAPLEX_PROGRAM_ID),
      tokenProgram: TOKEN_PROGRAM_ID,
      rent: SYSVAR_RENT_PUBKEY,
    } as any)
    .preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])
    .rpc();
  await pm.send.depositLiquidity(mB, 20);
  console.log("B market", mB.toBase58(), show(await pm.fetchMarket(mB)));
  const [auth] = PublicKey.findProgramAddressSync([Buffer.from("authority")], shieldProgramId());
  console.log("B creator ATA exists:", !!(await conn.getAccountInfo(getAssociatedTokenAddressSync(collateralMint(), auth, true))));
  await buy("B (PDA authority, separate deposit)", mB);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
