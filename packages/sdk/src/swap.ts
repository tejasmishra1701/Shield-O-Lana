// Selling outcome tokens back to a pm-AMM pool (mirrors compute_swap_output in the pm-AMM program).
// Reserves: x = YES, y = NO, price P = Phi(z) with z = (y - x) / L. On the curve y = L (z Phi(z) + phi(z)).
// A sale of d YES moves z to (y - x - d) / L and pays y - y'; a sale of d NO moves z up and pays x - x'.
import { PM_AMM_FEE, SLIPPAGE } from "./params.js";
import { normCdf } from "./pricing.js";

export type SwapDirection = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";
export type PoolReserves = { reserveYes: number; reserveNo: number; lEff: number };

const pdf = (z: number) => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);

/** The pool's reserves at z for an effective liquidity L. */
export function reservesAt(z: number, lEff: number): { reserveYes: number; reserveNo: number } {
  const reserveNo = lEff * (z * normCdf(z) + pdf(z));
  return { reserveYes: reserveNo - z * lEff, reserveNo };
}

/** Gross USDC out (raw units, before the fee) for selling `amountIn` YES or NO. */
export function sellOutput(pool: PoolReserves, amountIn: number, side: "yes" | "no"): number {
  if (!(pool.lEff > 0) || !(amountIn > 0)) return 0;
  const z = (pool.reserveNo - pool.reserveYes + (side === "yes" ? -amountIn : amountIn)) / pool.lEff;
  const after = reservesAt(z, pool.lEff);
  return Math.max(0, side === "yes" ? pool.reserveNo - after.reserveNo : pool.reserveYes - after.reserveYes);
}

/** The pm-AMM takes its 2% fee off the USDC output of a sale. */
export function quoteSell(a: { pool: PoolReserves; amountIn: number; side: "yes" | "no" }) {
  const gross = sellOutput(a.pool, a.amountIn, a.side);
  const fee = Math.ceil(gross * PM_AMM_FEE);
  const expectedOutput = Math.max(0, Math.floor(gross) - fee);
  return { amountIn: a.amountIn, fee, expectedOutput, minOutput: Math.floor(expectedOutput * (1 - SLIPPAGE)) };
}
