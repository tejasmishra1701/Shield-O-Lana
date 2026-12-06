// "Would Shield have paid?" Replays past days of hourly candles: each UTC day a position is opened at
// the first price, a Day shield is priced with the fair model from the 7 days before, and the day's
// highs and lows decide whether the strike was touched and the position liquidated.
import { PM_AMM_FEE, type Asset } from "./params.js";
import { estimateLiquidation } from "./liq.js";
import { sigmaFromCloses, touchProbability } from "./pricing.js";
import { selectStrike, type Side } from "./select.js";

export type Candle = { time: number; open: number; high: number; low: number; close: number };
export type ReplayDay = {
  start: number;
  spot: number;
  liq: number;
  strike: number;
  sigma: number;
  /** Modelled cost of `cover`: fair touch probability plus the pool fee. */
  premium: number;
  touched: boolean;
  touchTime: number | null;
  liquidated: boolean;
  /** Liquidated, yet the day closed back on the safe side of the liquidation price. */
  wick: boolean;
  payout: number;
  low: number;
  high: number;
  close: number;
  skipped?: "too_close";
};

const DAY = 86_400;
const HOUR = 3_600;
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function replay(candles: Candle[], a: { side: Side; leverage: number; cover: number; days?: number; asset?: Asset }) {
  const cs = [...candles].sort((x, y) => x.time - y.time);
  const out: ReplayDay[] = [];
  if (cs.length) {
    const end = cs[cs.length - 1].time + HOUR;
    const lastStart = Math.floor(end / DAY) * DAY - DAY;
    for (let start = lastStart - ((a.days ?? 7) - 1) * DAY; start <= lastStart; start += DAY) {
      const day = cs.filter((c) => c.time >= start && c.time < start + DAY);
      const history = cs.filter((c) => c.time >= start - 7 * DAY && c.time < start).map((c) => c.close);
      if (!day.length || history.length < 24) continue;
      out.push(oneDay(start, day, history, a));
    }
  }
  const live = out.filter((d) => !d.skipped);
  const premiums = round6(live.reduce((s, d) => s + d.premium, 0));
  const payouts = round6(live.reduce((s, d) => s + d.payout, 0));
  const liquidated = live.filter((d) => d.liquidated).length;
  const without = -a.cover * liquidated;
  return {
    days: out,
    summary: {
      days: live.length,
      touched: live.filter((d) => d.touched).length,
      liquidated,
      wicks: live.filter((d) => d.wick).length,
      premiums,
      payouts,
      /** Margin lost to liquidations, taking the margin equal to the cover. */
      without,
      withShield: round6(without - premiums + payouts),
    },
  };
}

function oneDay(start: number, day: Candle[], history: number[], a: { side: Side; leverage: number; cover: number; asset?: Asset }): ReplayDay {
  const long = a.side === "long";
  const spot = day[0].open;
  const liq = estimateLiquidation(a.side, spot, a.leverage);
  const sigma = sigmaFromCloses(history, HOUR);
  const low = Math.min(...day.map((c) => c.low));
  const high = Math.max(...day.map((c) => c.high));
  const close = day[day.length - 1].close;
  const base = { start, spot, liq, sigma, low, high, close };
  const k = selectStrike({ asset: a.asset ?? "SOL", side: a.side, liq, spot });
  if (!k.ok) return { ...base, strike: NaN, premium: 0, touched: false, touchTime: null, liquidated: false, wick: false, payout: 0, skipped: "too_close" };
  const hit = day.find((c) => (long ? c.low <= k.strike : c.high >= k.strike));
  const liquidated = long ? low <= liq : high >= liq;
  return {
    ...base,
    strike: k.strike,
    premium: round6((a.cover * touchProbability(spot, k.strike, sigma, DAY)) / (1 - PM_AMM_FEE)),
    touched: hit != null,
    touchTime: hit ? hit.time : null,
    liquidated,
    wick: liquidated && (long ? close > liq : close < liq),
    payout: hit ? a.cover : 0,
  };
}
