import { describe, expect, it } from "vitest";
import { poolFromMarket } from "../src/pool.js";

const Q = 2 ** 48; // I80F48 fixed-point scale
const BNlike = (x: number) => ({ toString: () => BigInt(Math.round(x)).toString() });

describe("poolFromMarket", () => {
  it("decodes I80F48 reserves and lZero into raw 6-decimal units", () => {
    // SPIKES S6: 20 mUSDC first deposit at 5% -> reserves YES ~ 20e6, NO ~ 0.25e6 raw.
    const mk = { reserveYes: BNlike(20e6 * Q), reserveNo: BNlike(0.25e6 * Q), lZero: BNlike(1e6 * Q), endTs: 1_000_400, lastAccrualTs: 1_000_000, resolved: false };
    const p = poolFromMarket(mk, 1_000_000);
    expect(p.reserveYes).toBeCloseTo(20e6, 0);
    expect(p.reserveNo).toBeCloseTo(0.25e6, 0);
    expect(p.lEff).toBeCloseTo(1e6 * 20, 0); // lZero x sqrt(400)
    expect(p.price).toBeGreaterThan(0);
    expect(p.price).toBeLessThan(0.5); // more YES than NO in the pool -> YES is cheap
  });

  it("re-projects reserves to `now` the way accrue_first does before a swap", () => {
    // Stored at lastAccrualTs with 400 s left; at `now` 100 s are left, so lEff halves.
    // accrue_first keeps the price (from the stored reserves at the old lEff) and rebuilds
    // the reserves for the new lEff; at a fixed price they scale linearly with lEff.
    const mk = { reserveYes: BNlike(20e6 * Q), reserveNo: BNlike(12e6 * Q), lZero: BNlike(1e6 * Q), endTs: 1_000_400, lastAccrualTs: 1_000_000, resolved: false };
    const atAccrual = poolFromMarket(mk, 1_000_000);
    const later = poolFromMarket(mk, 1_000_300);
    expect(later.lEff).toBeCloseTo(atAccrual.lEff / 2, 0);
    expect(later.reserveYes).toBeCloseTo(10e6, 0);
    expect(later.reserveNo).toBeCloseTo(6e6, 0);
    expect(later.price).toBeCloseTo(atAccrual.price, 9);
  });
});
