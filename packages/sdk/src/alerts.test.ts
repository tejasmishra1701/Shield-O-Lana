import { describe, expect, it } from "vitest";
import { shieldAlerts, type AlertRow } from "./alerts.js";

const T = 1_800_000_000;
const row = (o: Partial<AlertRow> = {}): AlertRow => ({ shield: "s1", asset: "SOL", direction: "below", strike: 60, expiryTs: T + 86_400, createdTs: T, status: "Open", claimed: false, yes: 10, ...o });

describe("shieldAlerts", () => {
  it("says nothing about a quiet open shield", () => {
    expect(shieldAlerts([row()], new Set(), T + 100).alerts).toEqual([]);
  });

  it("alerts once when a shield is touched, with the amount to claim", () => {
    const fired = new Set<string>();
    const a = shieldAlerts([row({ status: "Touched" })], fired, T + 100);
    expect(a.alerts).toHaveLength(1);
    expect(a.alerts[0]).toMatchObject({ kind: "touched", shield: "s1" });
    expect(a.alerts[0].body).toContain("10.00 USDC");
    expect(shieldAlerts([row({ status: "Touched" })], a.fired, T + 200).alerts).toEqual([]);
  });

  it("warns when the last fifth of the window begins, capped at 30 minutes", () => {
    // A day shield: 30 minutes before expiry.
    expect(shieldAlerts([row()], new Set(), T + 86_400 - 1900).alerts).toEqual([]);
    expect(shieldAlerts([row()], new Set(), T + 86_400 - 1700).alerts[0]).toMatchObject({ kind: "expiring" });
    // A 10-minute shield: 2 minutes before expiry.
    const demo = row({ expiryTs: T + 600 });
    expect(shieldAlerts([demo], new Set(), T + 400).alerts).toEqual([]);
    expect(shieldAlerts([demo], new Set(), T + 500).alerts[0]).toMatchObject({ kind: "expiring" });
  });

  it("reports an expiry without a touch, and stays quiet about shields that were sold or claimed", () => {
    expect(shieldAlerts([row({ status: "ResolvedNo" })], new Set(), T + 90_000).alerts[0]).toMatchObject({ kind: "expired" });
    expect(shieldAlerts([row({ status: "Touched", claimed: true })], new Set(), T + 100).alerts).toEqual([]);
    expect(shieldAlerts([row({ status: "Touched", yes: 0 })], new Set(), T + 100).alerts).toEqual([]);
    expect(shieldAlerts([row({ status: "Open", yes: 0 })], new Set(), T + 86_400 - 100).alerts).toEqual([]);
  });

  it("on the first look, marks what already happened as seen instead of alerting", () => {
    const a = shieldAlerts([row({ status: "ResolvedNo" }), row({ shield: "s2", status: "Touched" })], new Set(), T + 90_000, { silent: true });
    expect(a.alerts).toEqual([]);
    expect(shieldAlerts([row({ status: "ResolvedNo" }), row({ shield: "s2", status: "Touched" })], a.fired, T + 90_001).alerts).toEqual([]);
  });
});
