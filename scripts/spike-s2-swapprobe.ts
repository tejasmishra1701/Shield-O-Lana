// Isolate the InsufficientVault failure seen in S2: keeper-authority markets
// (no PDA) at 50% and 5% initial price, 20 mUSDC deposit, then a small buy by a
// second wallet. Market life 330 s; markets are left to expire.
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { devnet, keeper, pmAmmProgramId, collateralMint } from "./lib/env";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PmAmmClient } = require("@pm-amm/sdk");

async function main() {
  const conn = devnet();
  const payer = keeper();
  const provider = new AnchorProvider(conn, new Wallet(payer), { commitment: "confirmed" });
  const pm = PmAmmClient.fromProvider(provider, pmAmmProgramId(), collateralMint());

  const trader = Keypair.generate();
  const traderUsdc = getAssociatedTokenAddressSync(collateralMint(), trader.publicKey);
  await provider.sendAndConfirm(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: trader.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, traderUsdc, trader.publicKey, collateralMint()),
      createTransferInstruction(getAssociatedTokenAddressSync(collateralMint(), payer.publicKey), traderUsdc, payer.publicKey, 2_000_000),
    ),
  );
  const pmT = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), pmAmmProgramId(), collateralMint());

  for (const bps of [5000, 500]) {
    const { marketPda: mp } = await pm.send.createMarket({ name: `probe ${bps}`, durationSecs: 330, initialPriceBps: bps, depositUsdc: 20 });
    const marketPda = new PublicKey(mp);
    const m = await pm.fetchMarket(marketPda);
    console.log(`market ${bps}bps ${marketPda} reserves YES=${m.reserveYes} NO=${m.reserveNo} lZero=${m.lZero}`);
    for (const [dir, amt] of [["usdcToYes", 200_000], ["usdcToNo", 200_000]] as const) {
      try {
        const sig = await pmT.send.swap(marketPda, dir, amt, 0);
        const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        console.log(`  ${dir} ${amt / 1e6} OK CU=${tx?.meta?.computeUnitsConsumed} ${sig}`);
      } catch (e: any) {
        const line = (e.logs ?? e.transactionLogs ?? []).find((l: string) => l.includes("Error Code")) ?? e.message?.split("\n")[0];
        console.log(`  ${dir} ${amt / 1e6} FAIL ${line}`);
      }
    }
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
