// Rebalancer sizing (SPEC Section 7). A pm-AMM pool only follows the fair price when someone trades it
// there, so the keeper buys the cheap side with a capped clip of USDC whenever the gap leaves the band.
import { PM_AMM_FEE, REBALANCE_BAND_ABS, REBALANCE_BAND_REL } from "./params.js";
import { normCdf } from "./pricing.js";
import { reservesAt, type PoolReserves } from "./swap.js";

/** Smallest clip worth a transaction (raw USDC units). */
const DUST = 50_000;

/** Inverse normal CDF by bisection; the pool's z for a price. */
export function zOf(price: number): number {
  const p = Math.min(1 - 1e-9, Math.max(1e-9, price));
  let lo = -8;
  let hi = 8;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** True when the pool price is further from fair than 2 points or 25% of fair, whichever is larger. */
export function outsideBand(fair: number, poolPrice: number): boolean {
  return Math.abs(poolPrice - fair) > Math.max(REBALANCE_BAND_ABS, REBALANCE_BAND_REL * fair) + 1e-12;
}

/**
 * The trade that moves the pool to fair: which side to buy and the gross USDC (raw units) to spend,
 * capped by `budget`. Buying YES with u net USDC adds u NO to the pool; buying NO adds u YES.
 */
export function rebalanceClip(a: { pool: PoolReserves; poolPrice: number; fair: number; budget: number }): { side: "yes" | "no"; usdc: number } | null {
  if (!(a.pool.lEff > 0) || !Number.isFinite(a.poolPrice) || !outsideBand(a.fair, a.poolPrice)) return null;
  const target = reservesAt(zOf(a.fair), a.pool.lEff);
  const side = a.fair > a.poolPrice ? ("yes" as const) : ("no" as const);
  const net = side === "yes" ? target.reserveNo - a.pool.reserveNo : target.reserveYes - a.pool.reserveYes;
  const usdc = Math.min(Math.ceil(net / (1 - PM_AMM_FEE)), Math.floor(a.budget));
  return usdc >= DUST ? { side, usdc } : null;
}

/** True when the shares a clip buys are worth more at the fair price than the USDC it spends, fee included. */
export function clipPays(a: { side: "yes" | "no"; usdc: number; out: number; fair: number }): boolean {
  return a.out * (a.side === "yes" ? a.fair : 1 - a.fair) > a.usdc;
}
