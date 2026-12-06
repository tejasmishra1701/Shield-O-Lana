import { describe, expect, it } from "vitest";
import { replay, type Candle } from "./replay.js";
import { touchProbability } from "./pricing.js";

const DAY = 86_400;
const T0 = 1_796_256_000; // a UTC midnight
/** Flat hourly candles at `px`, with optional overrides by hour index from T0 - 7 days. */
function flat(px: number, hours: number, edits: Record<number, Partial<Candle>> = {}): Candle[] {
  return Array.from({ length: hours }, (_, i) => ({ time: T0 - 7 * DAY + i * 3600, open: px, high: px, low: px, close: px, ...edits[i] }));
}
const H = 7 * 24; // index of the first candle of the replayed day

describe("replay", () => {
  it("prices one day shield from the 7 days before it and marks a quiet day untouched", () => {
    const r = replay(flat(100, H + 24), { side: "long", leverage: 10, cover: 50, days: 1 });
    expect(r.days).toHaveLength(1);
    const d = r.days[0];
    expect(d.start).toBe(T0);
    expect(d.spot).toBe(100);
    expect(d.liq).toBeCloseTo(91, 6); // 100 * (1 - 1/10 + 0.01)
    expect(d.strike).toBe(91.5); // 91 * 1.0025 = 91.2275, up to the 0.5 grid
    expect(d.sigma).toBe(0.4); // flat closes clamp to the floor
    expect(d.premium).toBeCloseTo((50 * touchProbability(100, 91.5, 0.4, DAY)) / 0.98, 6);
    expect(d).toMatchObject({ touched: false, liquidated: false, wick: false, payout: 0 });
  });

  it("a wick through the liquidation price that closes back above it is a wick, and the shield pays", () => {
    const r = replay(flat(100, H + 24, { [H + 5]: { low: 90 } }), { side: "long", leverage: 10, cover: 50, days: 1 });
    expect(r.days[0]).toMatchObject({ touched: true, liquidated: true, wick: true, payout: 50, touchTime: T0 + 5 * 3600 });
    expect(r.summary).toMatchObject({ days: 1, touched: 1, liquidated: 1, wicks: 1, payouts: 50 });
    expect(r.summary.without).toBe(-50);
    expect(r.summary.withShield).toBeCloseTo(-r.days[0].premium, 6);
  });

  it("a touch of the strike that stops short of liquidation still pays", () => {
    const r = replay(flat(100, H + 24, { [H + 2]: { low: 91.4 } }), { side: "long", leverage: 10, cover: 50, days: 1 });
    expect(r.days[0]).toMatchObject({ touched: true, liquidated: false, wick: false, payout: 50 });
  });

  it("a day that ends below the liquidation price is a liquidation but not a wick", () => {
    const edits: Record<number, Partial<Candle>> = {};
    for (let i = H + 10; i < H + 24; i++) edits[i] = { open: 88, high: 88, low: 88, close: 88 };
    const r = replay(flat(100, H + 24, edits), { side: "long", leverage: 10, cover: 50, days: 1 });
    expect(r.days[0]).toMatchObject({ liquidated: true, wick: false });
  });

  it("shorts look at highs", () => {
    const r = replay(flat(100, H + 24, { [H + 1]: { high: 110 } }), { side: "short", leverage: 10, cover: 50, days: 1 });
    expect(r.days[0].liq).toBeCloseTo(109, 6);
    expect(r.days[0].strike).toBe(108.5);
    expect(r.days[0]).toMatchObject({ touched: true, liquidated: true, wick: true });
  });

  it("skips a day whose strike is too close to spot, and ignores incomplete days", () => {
    const r = replay(flat(100, H + 24 + 5), { side: "long", leverage: 50, cover: 50, days: 3 });
    expect(r.days.map((d) => d.start)).toEqual([T0 - 2 * DAY, T0 - DAY, T0]); // the 5 spare hours are not a day
    expect(r.days.every((d) => d.skipped === "too_close")).toBe(true);
    expect(r.summary).toMatchObject({ days: 0, premiums: 0, payouts: 0 });
  });

  it("leaves out days with less than a day of price history before them", () => {
    const r = replay(flat(100, H + 24).slice(H - 12), { side: "long", leverage: 10, cover: 50, days: 7 });
    expect(r.days).toHaveLength(0);
  });

  it("liquidation always implies a touch", () => {
    const candles = flat(100, H + 24).map((c, i) => (i >= H ? { ...c, low: 100 - ((i * 7) % 13), high: 100 + ((i * 5) % 11) } : c));
    for (const side of ["long", "short"] as const)
      for (const leverage of [5, 10, 20]) {
        const d = replay(candles, { side, leverage, cover: 10, days: 1 }).days[0];
        if (d.liquidated) expect(d.touched).toBe(true);
      }
  });

  it("puts the strike on the asset's own grid", () => {
    const r = replay(flat(46_000, H + 24), { side: "long", leverage: 10, cover: 50, days: 1, asset: "BTC" });
    // liq 41,860 * 1.0025 = 41,964.65, up to the 250 grid
    expect(r.days[0].strike).toBe(42_000);
  });
});
