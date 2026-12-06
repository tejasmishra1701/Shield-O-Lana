import { describe, expect, it } from "vitest";
import { dayExpiry, demoExpiry, ladderStrikes, selectStrike, toE8, weekExpiry } from "./select.js";

const ts = (iso: string) => Date.parse(iso) / 1000;

describe("selectStrike", () => {
  it("long with L = 136.05 gives K = 136.50 Below", () => {
    expect(selectStrike({ asset: "SOL", side: "long", liq: 136.05, spot: 150 })).toEqual({ ok: true, strike: 136.5, direction: "below" });
  });

  it("short with L = 163.95 gives K = 163.50 Above", () => {
    expect(selectStrike({ asset: "SOL", side: "short", liq: 163.95, spot: 150 })).toEqual({ ok: true, strike: 163.5, direction: "above" });
  });

  it("refuses a strike within MIN_DISTANCE of spot", () => {
    expect(selectStrike({ asset: "SOL", side: "long", liq: 148.6, spot: 150 })).toEqual({ ok: false, reason: "too_close" });
    expect(selectStrike({ asset: "SOL", side: "short", liq: 151.4, spot: 150 })).toEqual({ ok: false, reason: "too_close" });
  });

  it("refuses a strike on the wrong side of spot", () => {
    expect(selectStrike({ asset: "SOL", side: "long", liq: 160, spot: 150 })).toEqual({ ok: false, reason: "too_close" });
  });
});

describe("expiry selection", () => {
  it("Day picks the next 00:00 UTC", () => {
    expect(dayExpiry(ts("2026-12-06T10:00:00Z"))).toBe(ts("2026-12-07T00:00:00Z"));
  });

  it("Day with less than MIN_DAY_LEAD left rolls to the next day", () => {
    expect(dayExpiry(ts("2026-12-06T22:00:00Z"))).toBe(ts("2026-12-08T00:00:00Z"));
  });

  it("Week picks the next Friday 00:00 UTC", () => {
    expect(weekExpiry(ts("2026-12-06T10:00:00Z"))).toBe(ts("2026-12-11T00:00:00Z"));
  });

  it("Week with less than MIN_WEEK_LEAD left rolls a week", () => {
    expect(weekExpiry(ts("2026-12-10T12:00:00Z"))).toBe(ts("2026-12-18T00:00:00Z"));
    expect(weekExpiry(ts("2026-12-11T00:00:00Z"))).toBe(ts("2026-12-18T00:00:00Z"));
  });

  it("Demo is now + 10 minutes", () => {
    expect(demoExpiry(1_000)).toBe(1_600);
  });
});

describe("ladderStrikes", () => {
  it("puts each ladder offset on the strike grid", () => {
    expect(ladderStrikes("SOL", 150, [-0.03, -0.05, -0.08, -0.1, 0.03, 0.05, 0.1])).toEqual([
      { strike: 145.5, direction: "below" },
      { strike: 142.5, direction: "below" },
      { strike: 138, direction: "below" },
      { strike: 135, direction: "below" },
      { strike: 154.5, direction: "above" },
      { strike: 157.5, direction: "above" },
      { strike: 165, direction: "above" },
    ]);
  });
});

describe("toE8", () => {
  it("converts a USD price to Pyth e8 units exactly", () => {
    expect(toE8(136.5)).toBe(13_650_000_000n);
    expect(toE8(0.1 + 0.2)).toBe(30_000_000n);
  });
});

describe("selectStrike for Demo windows", () => {
  it("uses DEMO_STRIKE_STEP and DEMO_MIN_DISTANCE so a near-spot shield can be quoted", () => {
    // L = 60.40 -> 60.40 x 1.0025 = 60.551 -> up to the 0.01 step = 60.56; gap to 60.62 is 0.099%.
    expect(selectStrike({ asset: "SOL", side: "long", liq: 60.4, spot: 60.62, window: "demo" })).toEqual({ ok: true, strike: 60.56, direction: "below" });
  });

  it("still refuses a Demo strike closer than DEMO_MIN_DISTANCE", () => {
    expect(selectStrike({ asset: "SOL", side: "long", liq: 60.45, spot: 60.62, window: "demo" })).toEqual({ ok: false, reason: "too_close" });
  });
});
