// Prints what the rebalancer would trade right now, without sending anything.
//   pnpm --filter @shield/keeper exec tsx e2e/rebalance-dry.ts
import { clipPays, rebalanceClip, swapFee } from "@shield/sdk";
import { Keeper } from "../src/keeper.js";

async function main() {
  const k = new Keeper();
  const t = Math.floor(Date.now() / 1000);
  const [markets, spot, sigma] = await Promise.all([k.listMarkets(), k.latest(), k.sigmaAnnual()]);
  console.log(`spot ${spot.price.toFixed(3)} sigma ${sigma.toFixed(3)}`);
  for (const m of markets) {
    if (m.status !== "Open" || m.expiryTs - t < 3600) continue;
    const pool = await k.chain.pool(m.pmMarket, t + 20);
    if (!pool || !(pool.lEff > 0)) continue;
    const fair = k.fairPrice(spot.price, m.strike, sigma, m.expiryTs);
    const full = rebalanceClip({ pool, poolPrice: pool.price, fair, budget: 1e12 });
    const clip = rebalanceClip({ pool, poolPrice: pool.price, fair, budget: 10e6 });
    const out = clip ? k.chain.buyOutput(pool, clip.usdc - swapFee(clip.usdc), clip.side) / 1e6 : 0;
    console.log(`${m.direction} ${m.strike} ${((m.expiryTs - t) / 3600).toFixed(1)}h pool ${(pool.price * 100).toFixed(1)}% fair ${(fair * 100).toFixed(1)}% -> ${clip ? `buy ${clip.side} ${(clip.usdc / 1e6).toFixed(2)} for ${out.toFixed(2)} shares (to fair: ${(full!.usdc / 1e6).toFixed(2)})${clipPays({ side: clip.side, usdc: clip.usdc, out: out * 0.99e6, fair }) ? "" : " SKIPPED: does not pay"}` : "in band"}`);
  }
}
main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
