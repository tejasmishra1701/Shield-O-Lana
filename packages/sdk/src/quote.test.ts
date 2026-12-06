import { describe, expect, it } from "vitest";
import { quoteBuy } from "./quote.js";

// A pool at price 0.5 that never runs dry: every net USDC buys 2 YES.
const linear = (net: number) => 2 * net;

describe("quoteBuy", () => {
  it("returns the smallest amountIn whose fee-adjusted output reaches the cover", () => {
    const q = quoteBuy({ cover: 1_000_000, estimate: linear });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    // floor(510205 * 0.98) = 500000 -> 1,000,000 YES; 510204 nets 499999.
    expect(q.amountIn).toBe(510_205);
    expect(linear(Math.floor((q.amountIn - 1) * 0.98))).toBeLessThan(1_000_000);
    expect(q.fee).toBe(510_205 - 500_000);
  });

  it("sets minOutput to cover x (1 - SLIPPAGE)", () => {
    const q = quoteBuy({ cover: 1_000_000, estimate: linear });
    expect(q.ok && q.minOutput).toBe(990_000);
  });

  it("refuses a cover above MAX_COVER_SHARE of the YES reserve", () => {
    expect(quoteBuy({ cover: 1_000_000, estimate: linear, reserveYes: 3_000_000 })).toEqual({ ok: false, reason: "cover_too_large" });
    expect(quoteBuy({ cover: 1_000_000, estimate: linear, reserveYes: 4_000_000 }).ok).toBe(true);
  });

  it("refuses when the pool cannot deliver the cover", () => {
    expect(quoteBuy({ cover: 1_000_000, estimate: (n) => Math.min(2 * n, 800_000) })).toEqual({ ok: false, reason: "insufficient_liquidity" });
  });
});
