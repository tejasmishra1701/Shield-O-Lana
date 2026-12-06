import { describe, expect, it } from "vitest";
import { rowsFromSnapshot, ticksToUsd } from "../src/phoenix.js";

const SOL = { tickSize: 100, baseLotsDecimals: 2 };

describe("ticksToUsd", () => {
  it("converts SOL ticks at $0.01 a tick", () => {
    expect(ticksToUsd(14986n, SOL)).toBeCloseTo(149.86, 8);
  });
});

describe("rowsFromSnapshot", () => {
  const subs = [
    {
      subaccountIndex: 0,
      collateral: "5000000000",
      positions: [
        { symbol: "SOL", basePositionLots: "-37459", entryPriceUsd: "61.20" },
        { symbol: "BTC", basePositionLots: "0", entryPriceUsd: "0" },
      ],
      margin: { positions: { SOL: { liquidationPrice: { ui: "149.86" } } } },
    },
    {
      subaccountIndex: 2,
      collateral: "100000000",
      positions: [{ symbol: "SOL", basePositionLots: "1000", entryPriceUsd: "60" }],
      margin: { positions: { SOL: { liquidationPrice: { ui: "55.5" } } } },
    },
  ];

  it("maps side, size, collateral and the on-chain liquidation price", () => {
    const rows = rowsFromSnapshot(subs, { SOL }, (sub) => (sub === 0 ? { liqPrice: 149.9, markPrice: 61.5 } : undefined));
    expect(rows[0]).toEqual({
      symbol: "SOL",
      side: "short",
      sizeBase: 374.59,
      entryPrice: 61.2,
      markPrice: 61.5,
      collateralUsd: 5000,
      liqPrice: 149.9,
      liqSource: "hawkeye",
      subaccount: 0,
    });
  });

  it("falls back to the API liquidation price when the on-chain view is missing", () => {
    const rows = rowsFromSnapshot(subs, { SOL }, () => undefined);
    expect(rows[1]).toMatchObject({ side: "long", sizeBase: 10, liqPrice: 55.5, liqSource: "api", subaccount: 2, markPrice: null });
  });

  it("skips empty positions and unknown markets", () => {
    expect(rowsFromSnapshot(subs, { SOL }, () => undefined)).toHaveLength(2);
  });
});
