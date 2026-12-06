// Premium search (SPEC Section 3, "Sizing and premium"). The pm-AMM estimator is
// fee-unaware, so quote on the net-of-fee input and binary-search amountIn.
import { MAX_COVER_SHARE, PM_AMM_FEE, SLIPPAGE } from "./params.js";

export type Quote =
  | { ok: true; amountIn: number; fee: number; premium: number; minOutput: number; expectedOutput: number }
  | { ok: false; reason: "cover_too_large" | "insufficient_liquidity" };

/** Fee charged on a raw USDC input, rounded up (conservative). */
export const swapFee = (amountIn: number) => Math.ceil((amountIn * Math.round(PM_AMM_FEE * 10_000)) / 10_000);

/**
 * @param cover        YES shares wanted, raw 6-decimal units
 * @param estimate     net USDC in (raw) -> YES out (raw), fee-unaware
 * @param reserveYes   pool YES reserve (raw), for the MAX_COVER_SHARE cap
 */
export function quoteBuy(a: { cover: number; estimate: (netIn: number) => number; reserveYes?: number }): Quote {
  if (a.reserveYes !== undefined && a.cover > MAX_COVER_SHARE * a.reserveYes) return { ok: false, reason: "cover_too_large" };
  const out = (amountIn: number) => a.estimate(amountIn - swapFee(amountIn));
  let hi = Math.max(1, a.cover);
  for (let i = 0; out(hi) < a.cover; i++) {
    if (i > 40) return { ok: false, reason: "insufficient_liquidity" };
    hi *= 2;
  }
  let lo = 0; // out(lo) < cover
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (out(mid) >= a.cover) hi = mid;
    else lo = mid;
  }
  const fee = swapFee(hi);
  return { ok: true, amountIn: hi, fee, premium: hi, minOutput: Math.floor(a.cover * (1 - SLIPPAGE) + 1e-9), expectedOutput: out(hi) };
}
