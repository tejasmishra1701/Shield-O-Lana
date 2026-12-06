/**
 * Finds mainnet wallets with an open, leveraged SOL perp on Phoenix (read-only), for testing
 * the Watch address field and for the demo.
 * Usage: pnpm --filter @shield/scripts exec tsx find-phoenix-wallet.ts [maxDistancePct=30] [fills=100]
 */
import "dotenv/config";
import { Connection } from "@solana/web3.js";
import { createPhoenixClient } from "@ellipsis-labs/rise";

const API = process.env.PHOENIX_API_URL ?? "https://perp-api.phoenix.trade";
const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";

async function main() {
  const maxDist = Number(process.argv[2] ?? 30) / 100;
  const limit = Number(process.argv[3] ?? 100);
  const conn = new Connection(RPC);
  const client = createPhoenixClient({ apiUrl: API, rpcUrl: RPC, exchangeMetadata: { stream: false } });
  const fills: any = await (await fetch(`${API}/v1/trades/SOL/fills?limit=${limit}`)).json();
  const seen = new Set<string>();
  for (const f of fills.data ?? []) {
    const tx = await conn.getTransaction(f.transactionSignature, { maxSupportedTransactionVersion: 0 }).catch(() => null);
    const signer = tx?.transaction.message.staticAccountKeys?.[0]?.toBase58();
    await new Promise((r) => setTimeout(r, 250));
    if (!signer || seen.has(signer)) continue;
    seen.add(signer);
    const state: any = await client.api.traders().getTraderStateSnapshot(signer as any, { traderPdaIndex: 0 }).catch(() => null);
    for (const sub of state?.snapshot?.subaccounts ?? []) {
      for (const p of Array.isArray(sub.positions) ? sub.positions : []) {
        if (p.symbol !== "SOL" || BigInt(p.basePositionLots ?? 0) === 0n) continue;
        const liq = Number(sub.margin?.positions?.SOL?.liquidationPrice?.ui);
        const price = Number(f.price);
        const dist = Math.abs(liq - price) / price;
        if (!(liq > 0) || dist > maxDist) continue;
        const lots = Number(p.basePositionLots);
        console.log(`${signer}  sub ${sub.subaccountIndex}  ${lots > 0 ? "long" : "short"} ${Math.abs(lots) / 100} SOL  entry ${p.entryPriceUsd}  liq ${liq}  (${(dist * 100).toFixed(1)}% away)`);
      }
    }
  }
  console.log(`checked ${seen.size} wallets`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
