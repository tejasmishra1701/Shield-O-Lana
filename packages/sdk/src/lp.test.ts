import { describe, expect, it } from "vitest";
import { lpEstimate } from "./lp.js";

describe("lpEstimate", () => {
  it("values a share of the pool plus unclaimed residuals at the pool price", () => {
    // A tenth of a pool holding 50 YES and 15 NO, with 3 NO of residuals, at a 30% price.
    const e = lpEstimate({ shares: 10n, totalShares: 100n, reserveYes: 50e6, reserveNo: 15e6, excessYes: 0, excessNo: 3e6, price: 0.3 });
    expect(e.share).toBeCloseTo(0.1, 12);
    expect(e.yes).toBeCloseTo(5e6, 3);
    expect(e.no).toBeCloseTo(4.5e6, 3);
    // 5 YES at 0.30 + 4.5 NO at 0.70
    expect(e.value).toBeCloseTo(1.5e6 + 3.15e6, 3);
    // If the market is never touched only NO pays; if touched only YES pays.
    expect(e.ifNoTouch).toBeCloseTo(4.5e6, 3);
    expect(e.ifTouch).toBeCloseTo(5e6, 3);
  });

  it("handles Q64.64-sized share counts and an empty pool", () => {
    const e = lpEstimate({ shares: 1443063517727374972696n, totalShares: 15516812353260174972696n, reserveYes: 53.763e6, reserveNo: 16.255e6, excessYes: 0, excessNo: 0, price: 0.3 });
    expect(e.share).toBeCloseTo(0.093, 3);
    expect(lpEstimate({ shares: 0n, totalShares: 0n, reserveYes: 0, reserveNo: 0, excessYes: 0, excessNo: 0, price: NaN }).value).toBe(0);
  });

  it("adds residuals the pool has released since the position's last checkpoint", () => {
    // Devnet market ALt5xk after resolving NO: the sole LP is owed the 10.540636 YES and 0.519090 NO distributed.
    const e = lpEstimate({
      shares: 5629499534213120000000n,
      totalShares: 5629499534213120000000n,
      reserveYes: 0,
      reserveNo: 0,
      excessYes: 0,
      excessNo: 19970908,
      price: 0,
      cumYesPerShare: 148346271549527n,
      cumNoPerShare: 7305557348454n,
      yesCheckpoint: 0n,
      noCheckpoint: 0n,
    });
    expect(Math.abs(e.yes - 10540636)).toBeLessThanOrEqual(1);
    expect(Math.abs(e.no - (19970908 + 519090))).toBeLessThanOrEqual(1);
    expect(e.value).toBeCloseTo(e.no, 6);
  });

  it("owes nothing more once the checkpoint has caught up", () => {
    const e = lpEstimate({ shares: 5629499534213120000000n, totalShares: 5629499534213120000000n, reserveYes: 0, reserveNo: 0, excessYes: 0, excessNo: 0, price: 0, cumYesPerShare: 281474976710656n, cumNoPerShare: 409420419043n, yesCheckpoint: 281474976710656n, noCheckpoint: 409420419043n });
    expect(e.value).toBe(0);
  });
});
