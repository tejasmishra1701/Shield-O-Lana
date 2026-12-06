// Prints the raw LP accounting fields for the treasury in the given pm-AMM markets.
import { PublicKey } from "@solana/web3.js";
import { keeper } from "./lib/env";
import { clients } from "./lib/shield";
async function main() {
  const k = keeper();
  const { pm } = clients(k);
  for (const a of process.argv.slice(2)) {
    const market = new PublicKey(a);
    const m: any = await pm.fetchMarket(market);
    const lp: any = await pm.fetchLpPosition(market, k.publicKey);
    const s = (x: any) => x?.toString();
    console.log(a.slice(0, 6), "resolved", m.resolved, "win", m.winningSide, "\n market: reserveYes", s(m.reserveYes), "reserveNo", s(m.reserveNo), "cumYes", s(m.cumYesPerShare), "cumNo", s(m.cumNoPerShare), "totalShares", s(m.totalLpShares), "distYes", s(m.totalYesDistributed), "distNo", s(m.totalNoDistributed), "unclYes", s(m.unclaimedExcessYes), "unclNo", s(m.unclaimedExcessNo),
      "\n lp: shares", s(lp?.shares), "cpYes", s(lp?.yesPerShareCheckpoint), "cpNo", s(lp?.noPerShareCheckpoint), "exYes", s(lp?.excessYes), "exNo", s(lp?.excessNo), "dep", s(lp?.collateralDeposited));
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
