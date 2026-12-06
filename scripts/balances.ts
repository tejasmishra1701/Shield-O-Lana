// Prints SOL and mUSDC balances for the keeper (or a wallet given as argv[2]).
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { devnet, keeper, collateralMint } from "./lib/env";

async function main() {
  const conn = devnet();
  const owner = process.argv[2] ? new PublicKey(process.argv[2]) : keeper().publicKey;
  const sol = (await conn.getBalance(owner)) / LAMPORTS_PER_SOL;
  const ata = getAssociatedTokenAddressSync(collateralMint(), owner);
  const usdc = await conn.getTokenAccountBalance(ata).then((b) => b.value.uiAmount ?? 0).catch(() => 0);
  console.log(JSON.stringify({ wallet: owner.toBase58(), sol, musdc: usdc }));
}
main().catch((e) => { console.error(e); process.exit(1); });
