import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { allocationPda, marginPda, marginUsdcPda, vaultAuthorityPda, vaultPda, vaultPositionPda, vaultUsdcPda } from "./pda.js";
import { VAULT_CLOSE_LEAD, VAULT_SETTLE_DELAY, openSeriesExpiry, redeemValue, seriesPhase, seriesTimes, splitDeploy } from "./vault.js";

const PROGRAM = new PublicKey("8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ");
const DAY = 86400;
const E = 1_800_057_600; // a 00:00 UTC boundary
const u64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};

describe("vault and margin PDAs", () => {
  it("mirror the program's seeds", () => {
    const owner = PublicKey.unique();
    const barrier = PublicKey.unique();
    const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), u64(7n)], PROGRAM);
    expect(vaultPda(PROGRAM, 7n).equals(vault)).toBe(true);
    const want = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM)[0];
    expect(vaultAuthorityPda(PROGRAM, vault).equals(want([Buffer.from("vault_auth"), vault.toBuffer()]))).toBe(true);
    expect(vaultUsdcPda(PROGRAM, vault).equals(want([Buffer.from("vault_usdc"), vault.toBuffer()]))).toBe(true);
    expect(vaultPositionPda(PROGRAM, vault, owner).equals(want([Buffer.from("vpos"), vault.toBuffer(), owner.toBuffer()]))).toBe(true);
    expect(allocationPda(PROGRAM, vault, barrier).equals(want([Buffer.from("alloc"), vault.toBuffer(), barrier.toBuffer()]))).toBe(true);
    expect(marginPda(PROGRAM, owner).equals(want([Buffer.from("margin"), owner.toBuffer()]))).toBe(true);
    expect(marginUsdcPda(PROGRAM, owner).equals(want([Buffer.from("margin_usdc"), owner.toBuffer()]))).toBe(true);
  });
});

describe("vault series", () => {
  it("a series is named by its Day expiry: deposits close a fixed lead before, it settles after the proof window", () => {
    expect(E % DAY).toBe(0);
    expect(seriesTimes(E)).toEqual({ id: E, closeTs: E - VAULT_CLOSE_LEAD, settleTs: E + VAULT_SETTLE_DELAY });
  });

  it("the open series is the first Day expiry whose deposits stay open at least 30 minutes more", () => {
    const close = E - VAULT_CLOSE_LEAD;
    expect(openSeriesExpiry(close - 1801)).toBe(E);
    expect(openSeriesExpiry(close - 1799)).toBe(E + DAY);
    expect(openSeriesExpiry(close + 5)).toBe(E + DAY);
    expect(openSeriesExpiry(E - DAY - VAULT_CLOSE_LEAD - 3600)).toBe(E - DAY);
  });

  it("phases follow the on-chain state", () => {
    const t = seriesTimes(E);
    const base = { closeTs: t.closeTs, settleTs: t.settleTs, totalShares: 100n, totalDeployed: 0n, openAllocations: 0, settled: false };
    expect(seriesPhase(base, t.closeTs - 1)).toBe("open");
    expect(seriesPhase(base, t.closeTs)).toBe("closed");
    expect(seriesPhase({ ...base, totalDeployed: 100n, openAllocations: 3 }, t.closeTs + 60)).toBe("active");
    expect(seriesPhase({ ...base, totalDeployed: 100n, openAllocations: 3 }, t.settleTs + 60)).toBe("settling");
    expect(seriesPhase({ ...base, totalDeployed: 100n, openAllocations: 0 }, t.settleTs + 60)).toBe("settling");
    expect(seriesPhase({ ...base, totalDeployed: 100n, settled: true }, t.settleTs + 60)).toBe("settled");
    // Nothing was ever deployed: depositors simply leave at par.
    expect(seriesPhase(base, t.settleTs + 60)).toBe("closed");
  });

  it("splitDeploy spreads idle capital evenly, never under the minimum per pool, never over the total", () => {
    expect(splitDeploy(100_000_000n, 4, 1_000_000n)).toEqual([25_000_000n, 25_000_000n, 25_000_000n, 25_000_000n]);
    // 10 over 3 pools: the remainder goes to the first.
    const s = splitDeploy(10_000_001n, 3, 1_000_000n);
    expect(s.reduce((a, b) => a + b, 0n)).toBe(10_000_001n);
    expect(s.length).toBe(3);
    // Too little for every pool: fewer pools, each at least the minimum.
    expect(splitDeploy(2_500_000n, 5, 1_000_000n)).toEqual([1_250_000n, 1_250_000n]);
    expect(splitDeploy(999_999n, 5, 1_000_000n)).toEqual([]);
    expect(splitDeploy(5_000_000n, 0, 1_000_000n)).toEqual([]);
  });

  it("redeemValue is the floor of the pro rata share, as in the program", () => {
    expect(redeemValue(60_000_000n, 84_786_079n, 100_000_000n)).toBe(50_871_647n);
    expect(redeemValue(40_000_000n, 84_786_079n, 100_000_000n)).toBe(33_914_431n);
    expect(redeemValue(1n, 5n, 0n)).toBe(0n);
  });
});
