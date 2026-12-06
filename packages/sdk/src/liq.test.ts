import { describe, expect, it } from "vitest";
import { estimateLiquidation } from "./liq.js";

describe("estimateLiquidation (manual positions, SPEC Section 8)", () => {
  it("long: entry x (1 - 1/leverage + MANUAL_MAINT_MARGIN)", () => {
    expect(estimateLiquidation("long", 150, 10)).toBeCloseTo(136.5, 9);
  });
  it("short: entry x (1 + 1/leverage - MANUAL_MAINT_MARGIN)", () => {
    expect(estimateLiquidation("short", 150, 10)).toBeCloseTo(163.5, 9);
  });
  it("returns NaN for leverage at or below 1", () => {
    expect(estimateLiquidation("long", 150, 1)).toBeNaN();
  });
});
