import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { barrierPda, shieldPda } from "./pda.js";
import { PYTH_FEED_ID } from "./params.js";

const PROGRAM = new PublicKey("8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ");

describe("PDAs", () => {
  it("barrierPda uses seeds [barrier, feed, dir, strike LE, expiry LE] like the program", () => {
    const strike = Buffer.alloc(8);
    strike.writeBigUInt64LE(13_650_000_000n);
    const expiry = Buffer.alloc(8);
    expiry.writeBigInt64LE(1_800_003_600n);
    const [want] = PublicKey.findProgramAddressSync(
      [Buffer.from("barrier"), Buffer.from(PYTH_FEED_ID.SOL, "hex"), Buffer.from([0]), strike, expiry],
      PROGRAM,
    );
    expect(barrierPda(PROGRAM, PYTH_FEED_ID.SOL, "below", 13_650_000_000n, 1_800_003_600).equals(want)).toBe(true);
  });

  it("shieldPda uses seeds [shield, barrier, owner, id LE]", () => {
    const b = PublicKey.unique();
    const o = PublicKey.unique();
    const id = Buffer.alloc(8);
    id.writeBigUInt64LE(7n);
    const [want] = PublicKey.findProgramAddressSync([Buffer.from("shield"), b.toBuffer(), o.toBuffer(), id], PROGRAM);
    expect(shieldPda(PROGRAM, b, o, 7n).equals(want)).toBe(true);
  });
});
