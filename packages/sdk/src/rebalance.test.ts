import { describe, expect, it } from "vitest";
import { normCdf } from "./pricing.js";
import { reservesAt } from "./swap.js";
import { clipPays, outsideBand, rebalanceClip, zOf } from "./rebalance.js";

const L = 100e6;
const poolAt = (price: number) => ({ ...reservesAt(zOf(price), L), lEff: L });

describe("zOf", () => {
  it("inverts the normal CDF", () => {
    for (const p of [0.02, 0.25, 0.5, 0.9]) expect(normCdf(zOf(p))).toBeCloseTo(p, 6);
  });
});

describe("outsideBand", () => {
  it("uses 2 points for cheap markets and 25% of fair for dear ones, whichever is larger", () => {
    expect(outsideBand(0.05, 0.065)).toBe(false); // 1.5 points
    expect(outsideBand(0.05, 0.075)).toBe(true); // 2.5 points
    expect(outsideBand(0.4, 0.31)).toBe(false); // 9 points, band is 10
    expect(outsideBand(0.4, 0.29)).toBe(true); // 11 points
  });
});

describe("rebalanceClip", () => {
  it("does nothing inside the band", () => {
    expect(rebalanceClip({ pool: poolAt(0.1), poolPrice: 0.1, fair: 0.11, budget: 10e6 })).toBeNull();
  });

  it("buys YES when the pool is cheap, by the NO the pool must gain to reach fair, grossed up for the fee", () => {
    const pool = poolAt(0.1);
    const clip = rebalanceClip({ pool, poolPrice: 0.1, fair: 0.2, budget: 1e12 })!;
    expect(clip.side).toBe("yes");
    const net = reservesAt(zOf(0.2), L).reserveNo - pool.reserveNo;
    expect(clip.usdc).toBe(Math.ceil(net / 0.98));
    // Applying that net amount lands the pool on fair.
    const after = { reserveNo: pool.reserveNo + net };
    expect(after.reserveNo).toBeCloseTo(reservesAt(zOf(0.2), L).reserveNo, 0);
  });

  it("buys NO when the pool is dear, by the YES the pool must gain", () => {
    const pool = poolAt(0.5);
    const clip = rebalanceClip({ pool, poolPrice: 0.5, fair: 0.2, budget: 1e12 })!;
    expect(clip.side).toBe("no");
    expect(clip.usdc).toBe(Math.ceil((reservesAt(zOf(0.2), L).reserveYes - pool.reserveYes) / 0.98));
  });

  it("never spends more than the budget left, and skips dust", () => {
    const pool = poolAt(0.1);
    expect(rebalanceClip({ pool, poolPrice: 0.1, fair: 0.4, budget: 3e6 })!.usdc).toBe(3e6);
    expect(rebalanceClip({ pool, poolPrice: 0.1, fair: 0.4, budget: 40_000 })).toBeNull();
    expect(rebalanceClip({ pool, poolPrice: 0.1, fair: 0.4, budget: 0 })).toBeNull();
  });
});

describe("clipPays", () => {
  it("is true when the shares bought are worth more at fair than the USDC spent", () => {
    // 10 USDC for 19 NO at fair 16%: worth 19 * 0.84 = 15.96.
    expect(clipPays({ side: "no", usdc: 10e6, out: 19e6, fair: 0.16 })).toBe(true);
    expect(clipPays({ side: "yes", usdc: 2e6, out: 12e6, fair: 0.2 })).toBe(true);
  });

  it("is false when the fee eats the edge", () => {
    // 10 USDC for 9.97 NO can never pay back, whatever the fair price.
    expect(clipPays({ side: "no", usdc: 10e6, out: 9.97e6, fair: 0.005 })).toBe(false);
    expect(clipPays({ side: "yes", usdc: 2e6, out: 9e6, fair: 0.2 })).toBe(false);
  });
});
