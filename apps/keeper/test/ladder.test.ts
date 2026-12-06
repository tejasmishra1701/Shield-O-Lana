import { describe, expect, it } from "vitest";
import { missingLadderPoints } from "../src/ladder.js";

const targets = (spot: number) => [
  { strike: +(spot * 0.97).toFixed(1), direction: "below" as const },
  { strike: +(spot * 0.95).toFixed(1), direction: "below" as const },
  { strike: +(spot * 1.03).toFixed(1), direction: "above" as const },
];

describe("missingLadderPoints", () => {
  it("wants every rung for an empty expiry", () => {
    expect(missingLadderPoints([], targets(60))).toHaveLength(3);
  });

  it("creates nothing once a direction already has its full rung count, even after spot drifts", () => {
    const existing = targets(60).map((t) => ({ ...t }));
    expect(missingLadderPoints(existing, targets(62))).toEqual([]);
  });

  it("fills only the rungs a partial ladder is missing", () => {
    const existing = [{ strike: 58.2, direction: "below" as const }];
    expect(missingLadderPoints(existing, targets(60))).toEqual([
      { strike: 57, direction: "below" },
      { strike: 61.8, direction: "above" },
    ]);
  });
});
