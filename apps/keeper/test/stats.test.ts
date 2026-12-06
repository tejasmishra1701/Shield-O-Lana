import { describe, expect, it } from "vitest";
import { summarize, tradeFromTx } from "../src/stats.js";

const MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const USER = "DPXV9BTovkioucTrsUsagZMMSkTbZq4Cu8MMoSWbXLzv";
const KEEPER = "4p5cyZbcyMTJTdivU3bTDRJvRKkXWDN89Hn7tDuiTNow";

const tx = (signer: string, pre: string, post: string, logs = ["Program log: Instruction: Swap"]) => ({
  blockTime: 1796582357,
  transaction: { message: { staticAccountKeys: [{ toBase58: () => signer }] } },
  meta: {
    err: null,
    logMessages: logs,
    preTokenBalances: [
      { owner: signer, mint: MINT, uiTokenAmount: { amount: pre } },
      { owner: "pool", mint: MINT, uiTokenAmount: { amount: "50000000" } },
    ],
    postTokenBalances: [
      { owner: signer, mint: MINT, uiTokenAmount: { amount: post } },
      { owner: "pool", mint: MINT, uiTokenAmount: { amount: "55000000" } },
    ],
  },
});

describe("tradeFromTx", () => {
  it("reads a buy: the signer's USDC falls by the amount paid", () => {
    expect(tradeFromTx(tx(USER, "1000000000", "994731788"), "sig1", "mkt", MINT, new Set())).toEqual({
      sig: "sig1",
      market: "mkt",
      signer: USER,
      usdc: 5.268212,
      kind: "buy",
      ts: 1796582357,
    });
  });

  it("reads a sell: the signer's USDC rises", () => {
    expect(tradeFromTx(tx(USER, "1000000", "3500000"), "s", "m", MINT, new Set())).toMatchObject({ usdc: 2.5, kind: "sell" });
  });

  it("ignores the keeper, failed transactions and non-swaps", () => {
    expect(tradeFromTx(tx(KEEPER, "100", "50"), "s", "m", MINT, new Set([KEEPER]))).toBeNull();
    expect(tradeFromTx({ ...tx(USER, "100", "50"), meta: { ...tx(USER, "100", "50").meta, err: {} } }, "s", "m", MINT, new Set())).toBeNull();
    expect(tradeFromTx(tx(USER, "100", "50", ["Program log: Instruction: ClaimWinnings"]), "s", "m", MINT, new Set())).toBeNull();
  });

  it("ignores a swap that moves no USDC", () => {
    expect(tradeFromTx(tx(USER, "100", "100"), "s", "m", MINT, new Set())).toBeNull();
  });
});

describe("summarize", () => {
  it("counts users from trades and shields, and fees at 2% of volume", () => {
    const s = summarize(
      [
        { sig: "a", market: "m", signer: "u1", usdc: 10, kind: "buy", ts: 1 },
        { sig: "b", market: "m", signer: "u2", usdc: 5, kind: "sell", ts: 2 },
        { sig: "c", market: "n", signer: "u1", usdc: 5, kind: "buy", ts: 3 },
      ],
      [
        { owner: "u1", cover: 10, premium: 5, claimed: true },
        { owner: "u3", cover: 4, premium: 1, claimed: false },
      ],
      [{ status: "Open" }, { status: "Touched" }, { status: "ResolvedYes" }, { status: "ResolvedNo" }],
    );
    expect(s).toEqual({
      users: 3,
      trades: 3,
      volumeUsdc: 20,
      feesUsdc: 0.4,
      shields: 2,
      coverSold: 14,
      premiumsUsdc: 6,
      payoutsUsdc: 10,
      markets: 4,
      marketsTouched: 2,
    });
  });
});
