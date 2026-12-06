import { describe, expect, it } from "vitest";
import { HourlyBudget } from "../src/budget.js";

describe("HourlyBudget", () => {
  it("caps each key and the total within one hour", () => {
    const b = new HourlyBudget(10, 25);
    const t = 3600 * 100 + 5;
    expect(b.left("a", t)).toBe(10);
    b.spend("a", 4, t);
    expect(b.left("a", t)).toBe(6);
    b.spend("a", 6, t);
    expect(b.left("a", t)).toBe(0);
    b.spend("b", 10, t);
    // 20 of the total 25 is gone, so a fresh key only gets 5.
    expect(b.left("c", t)).toBe(5);
  });

  it("starts again in the next hour", () => {
    const b = new HourlyBudget(10, 25);
    b.spend("a", 10, 3600 * 100 + 3599);
    expect(b.left("a", 3600 * 100 + 3599)).toBe(0);
    expect(b.left("a", 3600 * 101)).toBe(10);
  });
});
