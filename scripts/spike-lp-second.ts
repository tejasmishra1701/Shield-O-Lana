// Spike for open liquidity: can a second wallet add liquidity to a live Shield pool, and get it back?
// Usage: pnpm --filter @shield/scripts exec tsx spike-lp-second.ts <pmMarket> [usdc]
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { collateralMint, keeper } from "./lib/env";
import { authorityPda, clients, cuLimit } from "./lib/shield";

const bal = (conn: any, owner: PublicKey, mint: PublicKey): Promise<number> =>
  conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner)).then((b: any) => Number(b.value.amount) / 1e6).catch(() => 0);
const q48 = (x: any) => Number(BigInt(x.toString()) / (1n << 28n)) / 2 ** 20 / 1e6;

async function main() {
  const market = new PublicKey(process.argv[2]);
  const amount = Number(process.argv[3] ?? 5);
  const k = keeper();
  const u = Keypair.generate();
  const K = clients(k);
  const U = clients(u);
  const mint = collateralMint();
  const yesMint: PublicKey = K.pm.yesMint(market);
  const noMint: PublicKey = K.pm.noMint(market);
  const show = async (label: string) => {
    const m: any = await K.pm.fetchMarket(market);
    const lpK: any = await K.pm.fetchLpPosition(market, k.publicKey).catch(() => null);
    const lpU: any = await K.pm.fetchLpPosition(market, u.publicKey).catch(() => null);
    console.log(`${label}: reserves YES ${q48(m.reserveYes).toFixed(3)} NO ${q48(m.reserveNo).toFixed(3)} lZero ${q48(m.lZero).toFixed(3)} | shares treasury ${lpK?.shares?.toString() ?? "-"} user ${lpU?.shares?.toString() ?? "-"} | user USDC ${await bal(K.conn, u.publicKey, mint)} YES ${await bal(K.conn, u.publicKey, yesMint)} NO ${await bal(K.conn, u.publicKey, noMint)}`);
    return { m, lpU };
  };
  const ata = (owner: PublicKey, m: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(m, owner), owner, m);

  console.log(`user ${u.publicKey.toBase58()}`);
  await K.provider.sendAndConfirm(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: u.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(k.publicKey, getAssociatedTokenAddressSync(mint, u.publicKey), u.publicKey, mint),
      createTransferInstruction(getAssociatedTokenAddressSync(mint, k.publicKey), getAssociatedTokenAddressSync(mint, u.publicKey), k.publicKey, Math.round(amount * 1e6)),
    ),
  );
  await show("before");
  try {

  const dep = await U.provider.sendAndConfirm(new Transaction().add(cuLimit(1_400_000), ata(u.publicKey, yesMint), ata(u.publicKey, noMint), await U.pm.ix.depositLiquidity({ signer: u.publicKey, market, amount: Math.round(amount * 1e6) })));
  console.log(`deposit ${amount}: ${dep}`);
  await show("after deposit");

  // A buy by the treasury after the second deposit (the S2 gotcha was InsufficientVault after a late first deposit).
  const swap = await K.provider.sendAndConfirm(new Transaction().add(cuLimit(1_400_000), ata(k.publicKey, yesMint), ata(k.publicKey, noMint), await K.pm.ix.swap({ signer: k.publicKey, market, direction: "usdcToYes", amountIn: 500_000, minOutput: 1, creatorAuthority: authorityPda() })));
  console.log(`treasury buys YES with 0.5: ${swap}`);
  await show("after swap");

  const res = await U.provider.sendAndConfirm(new Transaction().add(cuLimit(600_000), await U.pm.ix.claimLpResiduals({ signer: u.publicKey, market })));
  console.log(`user claims residuals: ${res}`);
  const { lpU } = await show("after residuals");
  const wd = await U.provider.sendAndConfirm(new Transaction().add(cuLimit(800_000), await U.pm.ix.withdrawLiquidity({ signer: u.publicKey, market, sharesToBurn: lpU.shares })));
  console.log(`user withdraws all: ${wd}`);
  await show("after withdraw");

  } catch (e: any) {
    console.log("FAILED:", String(e.message ?? e).slice(0, 300), (e.logs ?? []).slice(-6));
  }
  const [yes, no] = [await bal(K.conn, u.publicKey, yesMint), await bal(K.conn, u.publicKey, noMint)];
  const pairs = Math.floor(Math.min(yes, no) * 1e6);
  if (pairs > 0) await U.provider.sendAndConfirm(new Transaction().add(cuLimit(300_000), await U.pm.ix.redeemPair({ signer: u.publicKey, market, amount: String(pairs) })));
  await show(`after redeeming ${pairs / 1e6} pairs`);

  // Hand everything left back to the treasury.
  const usdc = Math.floor((await bal(K.conn, u.publicKey, mint)) * 1e6);
  const back = new Transaction();
  if (usdc > 0) back.add(createTransferInstruction(getAssociatedTokenAddressSync(mint, u.publicKey), getAssociatedTokenAddressSync(mint, k.publicKey), u.publicKey, usdc));
  for (const [m, v] of [[yesMint, yes * 1e6 - pairs], [noMint, no * 1e6 - pairs]] as const) if (v >= 1) back.add(createTransferInstruction(getAssociatedTokenAddressSync(m, u.publicKey), getAssociatedTokenAddressSync(m, k.publicKey), u.publicKey, Math.floor(v)));
  if (back.instructions.length) await U.provider.sendAndConfirm(back);
  const lamports = await K.conn.getBalance(u.publicKey);
  if (lamports > 10_000) await U.provider.sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: u.publicKey, toPubkey: k.publicKey, lamports: lamports - 5_000 })));
  console.log(`returned ${usdc / 1e6} USDC and leftovers to the treasury`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
