// Pulls the treasury's liquidity out of barrier markets that hold no shields (e.g. duplicate
// ladder rungs) and redeems YES+NO pairs back to mUSDC.
// Usage: pnpm --filter @shield/scripts exec tsx withdraw-lp.ts <barrier> [barrier...]
import { PublicKey, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { collateralMint, keeper } from "./lib/env";
import { clients, cuLimit, explorer } from "./lib/shield";

async function bal(conn: any, owner: PublicKey, mint: PublicKey): Promise<bigint> {
  return conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner)).then((b: any) => BigInt(b.value.amount)).catch(() => 0n);
}

async function main() {
  const k = keeper();
  const { conn, provider, program, pm } = clients(k);
  const usdcBefore = await bal(conn, k.publicKey, collateralMint());
  for (const arg of process.argv.slice(2)) {
    const barrier = new PublicKey(arg);
    const b = await program.account.barrierMarket.fetch(barrier);
    if (b.shieldCount > 0) {
      console.log(`${arg}: has ${b.shieldCount} shields, skipped`);
      continue;
    }
    const market: PublicKey = b.pmMarket;
    const lp = await pm.fetchLpPosition(market, k.publicKey);
    const yesMint: PublicKey = pm.yesMint(market);
    const noMint: PublicKey = pm.noMint(market);
    const p = k.publicKey;
    const atas = [yesMint, noMint].map((m) => createAssociatedTokenAccountIdempotentInstruction(p, getAssociatedTokenAddressSync(m, p), p, m));
    const ixs = [...atas];
    // Residuals first: withdrawing every share closes the LpPosition account.
    ixs.push(await pm.ix.claimLpResiduals({ signer: p, market }));
    if (lp && BigInt(lp.shares.toString()) > 0n) ixs.push(await pm.ix.withdrawLiquidity({ signer: p, market, sharesToBurn: lp.shares }));
    const sig = await provider.sendAndConfirm(new Transaction().add(cuLimit(800_000), ...ixs));
    const [yes, no] = [await bal(conn, p, yesMint), await bal(conn, p, noMint)];
    const pairs = yes < no ? yes : no;
    let rsig = "";
    if (pairs > 0n) rsig = await provider.sendAndConfirm(new Transaction().add(cuLimit(300_000), await pm.ix.redeemPair({ signer: p, market, amount: pairs.toString() })));
    console.log(`${arg}: withdrew ${explorer(sig)}; YES ${Number(yes) / 1e6} NO ${Number(no) / 1e6}; redeemed ${Number(pairs) / 1e6} pairs ${rsig && explorer(rsig)}`);
  }
  const usdcAfter = await bal(conn, k.publicKey, collateralMint());
  console.log(`treasury mUSDC ${Number(usdcBefore) / 1e6} -> ${Number(usdcAfter) / 1e6}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
