import { describe, expect, it } from "vitest";
import { initPriceBps, sigmaFromCloses, touchProbability } from "./pricing.js";
import { VOL_CAP, VOL_FLOOR, VOL_MARKUP } from "./params.js";

const DAY = 86_400;

describe("touchProbability", () => {
  it("matches the 1-day test vector (spot 150, K 136.5, sigma 0.80)", () => {
    expect(touchProbability(150, 136.5, 0.8, DAY)).toBeCloseTo(0.0255, 2);
    expect(Math.abs(touchProbability(150, 136.5, 0.8, DAY) - 0.0255)).toBeLessThanOrEqual(0.001);
  });

  it("matches the 7-day test vector", () => {
    expect(Math.abs(touchProbability(150, 136.5, 0.8, 7 * DAY) - 0.413)).toBeLessThanOrEqual(0.003);
  });

  it("is 0 at zero time to expiry", () => {
    expect(touchProbability(150, 136.5, 0.8, 0)).toBe(0);
  });

  it("is 1 when the strike equals spot", () => {
    expect(touchProbability(150, 150, 0.8, DAY)).toBe(1);
  });

  it("rises with time", () => {
    expect(touchProbability(150, 136.5, 0.8, 2 * DAY)).toBeGreaterThan(touchProbability(150, 136.5, 0.8, DAY));
  });

  it("rises with volatility", () => {
    expect(touchProbability(150, 136.5, 1.2, DAY)).toBeGreaterThan(touchProbability(150, 136.5, 0.8, DAY));
  });

  it("falls with distance, for Below and Above strikes", () => {
    expect(touchProbability(150, 130, 0.8, DAY)).toBeLessThan(touchProbability(150, 136.5, 0.8, DAY));
    expect(touchProbability(150, 170, 0.8, DAY)).toBeLessThan(touchProbability(150, 163.5, 0.8, DAY));
    expect(touchProbability(150, 163.5, 0.8, DAY)).toBeGreaterThan(0);
  });
});

describe("sigmaFromCloses", () => {
  it("clamps flat prices up to VOL_FLOOR", () => {
    expect(sigmaFromCloses(Array(50).fill(150), 3600)).toBe(VOL_FLOOR);
  });

  it("clamps wild prices down to VOL_CAP", () => {
    const closes = Array.from({ length: 50 }, (_, i) => (i % 2 ? 200 : 100));
    expect(sigmaFromCloses(closes, 3600)).toBe(VOL_CAP);
  });

  it("annualises hourly log-return volatility and applies VOL_MARKUP", () => {
    // Alternating +/- r log returns: sample stdev = r * sqrt(n / (n - 1)).
    const r = 0.006;
    const closes = [100];
    for (let i = 0; i < 40; i++) closes.push(closes[i] * Math.exp(i % 2 ? -r : r));
    const n = 40;
    const expected = r * Math.sqrt(n / (n - 1)) * Math.sqrt(8760) * VOL_MARKUP;
    expect(expected).toBeGreaterThan(VOL_FLOOR);
    expect(expected).toBeLessThan(VOL_CAP);
    expect(sigmaFromCloses(closes, 3600)).toBeCloseTo(expected, 6);
  });
});

describe("initPriceBps", () => {
  it("converts a probability to bps, clamped to [100, 9900]", () => {
    expect(initPriceBps(0.0255)).toBe(255);
    expect(initPriceBps(0.0001)).toBe(100);
    expect(initPriceBps(0.999)).toBe(9900);
  });
});
