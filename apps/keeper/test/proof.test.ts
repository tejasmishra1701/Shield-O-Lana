import { describe, expect, it } from "vitest";
import { candidateBars, crosses, probeTimes } from "../src/proof.js";

const bar = (time: number, low: number, high: number) => ({ time, low, high });

describe("crosses", () => {
  it("a below market is crossed at or under the strike, an above market at or over it", () => {
    expect(crosses("below", 60, 60)).toBe(true);
    expect(crosses("below", 60, 60.01)).toBe(false);
    expect(crosses("above", 60, 60)).toBe(true);
    expect(crosses("above", 60, 59.99)).toBe(false);
  });
});

describe("candidateBars", () => {
  const bars = [bar(0, 60.5, 61), bar(60, 59.8, 60.6), bar(120, 60.05, 60.4), bar(180, 59.2, 60.1), bar(240, 60.3, 60.9)];

  it("below: bars whose low reaches the strike, deepest first", () => {
    expect(candidateBars(bars, "below", 60, { from: 0, to: 300, period: 60, tolerance: 0 })).toEqual([180, 60]);
  });

  it("the tolerance lets in near misses, since the candle venue is not the oracle", () => {
    expect(candidateBars(bars, "below", 60, { from: 0, to: 300, period: 60, tolerance: 0.001 })).toEqual([180, 60, 120]);
  });

  it("above: bars whose high reaches the strike, highest first", () => {
    expect(candidateBars(bars, "above", 60.6, { from: 0, to: 300, period: 60, tolerance: 0 })).toEqual([0, 240, 60]);
  });

  it("leaves out bars wholly outside the market's window and caps the list", () => {
    expect(candidateBars(bars, "below", 60, { from: 0, to: 170, period: 60, tolerance: 0 })).toEqual([60]);
    expect(candidateBars(bars, "below", 60, { from: 61, to: 300, period: 60, tolerance: 0 })).toEqual([180, 60]);
    expect(candidateBars(bars, "below", 60, { from: 120, to: 300, period: 60, tolerance: 0 })).toEqual([180]);
    expect(candidateBars(bars, "below", 61, { from: 0, to: 300, period: 60, tolerance: 0, max: 2 })).toEqual([180, 60]);
  });
});

describe("probeTimes", () => {
  it("steps through a bar, clipped to the market's window", () => {
    expect(probeTimes(60, { from: 0, to: 1000, period: 60, step: 20 })).toEqual([60, 80, 100]);
    expect(probeTimes(60, { from: 75, to: 95, period: 60, step: 10 })).toEqual([80, 90]);
    expect(probeTimes(60, { from: 200, to: 300, period: 60, step: 10 })).toEqual([]);
  });
});
