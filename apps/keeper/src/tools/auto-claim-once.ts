// Pays every delegated, unclaimed shield on one barrier market into its owner's margin account.
//   pnpm --filter @shield/keeper exec tsx src/tools/auto-claim-once.ts <barrier market>
import { PublicKey } from "@solana/web3.js";
import { STATUS, marginUsdcPda } from "@shield/sdk";
import { Chain } from "../chain.js";

async function main() {
  const chain = new Chain();
  const barrier = new PublicKey(process.argv[2]);
  const b: any = await chain.program.account.barrierMarket.fetch(barrier);
  const status = STATUS[b.status as number];
  const list = await chain.autoClaimable(barrier.toBase58(), b.pmMarket.toBase58());
  console.log(`${status}: ${list.length} delegated shield(s)`);
  for (const c of list) {
    const sig = await chain.autoClaim(c, barrier.toBase58(), b.pmMarket.toBase58(), status === "Touched");
    const held = await chain.conn.getTokenAccountBalance(marginUsdcPda(chain.programId, c.owner));
    console.log(`cover ${Number(c.cover) / 1e6} -> ${sig ?? "treasury short of NO"}; margin account of ${c.owner.toBase58()} holds ${held.value.uiAmountString}`);
  }
}
main().then(() => process.exit(0)).catch((e) => (console.error(e), process.exit(1)));
