import { describe, expect, it } from "vitest";
import { normCdf } from "./pricing.js";
import { quoteSell, reservesAt, sellOutput } from "./swap.js";

const L = 100_000_000;
const pool = (z: number) => ({ ...reservesAt(z, L), lEff: L });

describe("reservesAt", () => {
  it("gives equal reserves at a 50% price", () => {
    const r = reservesAt(0, L);
    expect(r.reserveYes).toBeCloseTo(r.reserveNo, 6);
    expect(r.reserveYes).toBeCloseTo(L * 0.3989422804, 0);
  });
});

describe("sellOutput", () => {
  it("pays about price x amount for a small YES sale", () => {
    const p = pool(0.3);
    expect(sellOutput(p, 1_000, "yes") / 1_000).toBeCloseTo(normCdf(0.3), 3);
  });

  it("pays about (1 - price) x amount for a small NO sale", () => {
    const p = pool(0.3);
    expect(sellOutput(p, 1_000, "no") / 1_000).toBeCloseTo(1 - normCdf(0.3), 3);
  });

  it("pays less per share as the sale grows", () => {
    const p = pool(0);
    expect(sellOutput(p, 20_000_000, "yes") / 20_000_000).toBeLessThan(sellOutput(p, 1_000_000, "yes") / 1_000_000);
  });

  it("matches the pool's new NO reserve: output = y - y'", () => {
    const p = pool(0.2);
    const d = 5_000_000;
    const after = reservesAt((p.reserveNo - p.reserveYes - d) / L, L);
    expect(sellOutput(p, d, "yes")).toBeCloseTo(p.reserveNo - after.reserveNo, 3);
  });
});

describe("quoteSell", () => {
  it("takes the 2% fee off the output and leaves 1% slippage room", () => {
    const p = pool(0);
    const q = quoteSell({ pool: p, amountIn: 10_000_000, side: "yes" });
    const gross = sellOutput(p, 10_000_000, "yes");
    expect(q.fee).toBe(Math.ceil(gross * 0.02));
    expect(q.expectedOutput).toBe(Math.floor(gross) - q.fee);
    expect(q.minOutput).toBe(Math.floor(q.expectedOutput * 0.99));
  });
});
