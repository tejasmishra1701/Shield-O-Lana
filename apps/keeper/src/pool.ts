// pm-AMM Market account -> pool view as a swap at `now` would see it.
// Reserves and lZero are I80F48 fixed-point (value x 2^48) in raw 6-decimal USDC units (SPIKES S6).
// Before every swap the program runs accrue_first: it takes the price from the stored reserves at
// lEff(lastAccrualTs), then rebuilds the reserves at that price for lEff(now). At a fixed price the
// reserves scale linearly with lEff, so they shrink by sqrt((T - now) / (T - lastAccrualTs)).
import { require } from "./env.js";

const pmMath = require("@pm-amm/sdk/math");

export type PoolView = { reserveYes: number; reserveNo: number; lEff: number; price: number; resolved: boolean };

type MarketLike = { reserveYes: any; reserveNo: any; lZero: any; endTs: any; lastAccrualTs: any; resolved: boolean };

export function poolFromMarket(mk: MarketLike, now: number): PoolView {
  const lZero = pmMath.i80f48ToNumber(mk.lZero);
  const end = Number(mk.endTs);
  const tOld = Math.max(0, end - Number(mk.lastAccrualTs));
  const tNew = Math.max(0, end - Math.max(now, Number(mk.lastAccrualTs)));
  const lEffOld = lZero * Math.sqrt(tOld);
  const lEff = lZero * Math.sqrt(tNew);
  const xOld = pmMath.i80f48ToNumber(mk.reserveYes);
  const yOld = pmMath.i80f48ToNumber(mk.reserveNo);
  const price = lEffOld > 0 ? pmMath.priceFromReserves(xOld, yOld, lEffOld) : NaN;
  const scale = lEffOld > 0 ? lEff / lEffOld : 0;
  return { reserveYes: xOld * scale, reserveNo: yOld * scale, lEff, price, resolved: mk.resolved };
}
