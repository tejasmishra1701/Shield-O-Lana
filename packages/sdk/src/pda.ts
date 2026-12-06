// Shield program PDAs (seeds mirror programs/shield/src/state.rs).
import { PublicKey } from "@solana/web3.js";
import type { Direction } from "./select.js";

export const DIRECTION_CODE: Record<Direction, number> = { below: 0, above: 1 };
export const STATUS = ["Open", "Touched", "ResolvedYes", "ResolvedNo"] as const;
export type Status = (typeof STATUS)[number];

const u64le = (v: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};
const i64le = (v: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, v, true);
  return b;
};
const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const utf8 = (s: string) => new TextEncoder().encode(s);

export const configPda = (programId: PublicKey) => PublicKey.findProgramAddressSync([utf8("config")], programId)[0];
export const authorityPda = (programId: PublicKey) => PublicKey.findProgramAddressSync([utf8("authority")], programId)[0];

export function barrierPda(programId: PublicKey, feedHex: string, direction: Direction, strikeE8: bigint, expiryTs: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [utf8("barrier"), hex(feedHex), Uint8Array.of(DIRECTION_CODE[direction]), u64le(strikeE8), i64le(BigInt(expiryTs))],
    programId,
  )[0];
}

export function shieldPda(programId: PublicKey, barrier: PublicKey, owner: PublicKey, shieldId: bigint): PublicKey {
  return PublicKey.findProgramAddressSync([utf8("shield"), barrier.toBytes(), owner.toBytes(), u64le(shieldId)], programId)[0];
}

// Underwriting vault and margin accounts.
export const vaultPda = (programId: PublicKey, vaultId: bigint) => PublicKey.findProgramAddressSync([utf8("vault"), u64le(vaultId)], programId)[0];
/** Signs for a vault and owns its token accounts. */
export const vaultAuthorityPda = (programId: PublicKey, vault: PublicKey) => PublicKey.findProgramAddressSync([utf8("vault_auth"), vault.toBytes()], programId)[0];
/** A series' one collateral account: the program accepts no other. */
export const vaultUsdcPda = (programId: PublicKey, vault: PublicKey) => PublicKey.findProgramAddressSync([utf8("vault_usdc"), vault.toBytes()], programId)[0];
export const vaultPositionPda = (programId: PublicKey, vault: PublicKey, owner: PublicKey) =>
  PublicKey.findProgramAddressSync([utf8("vpos"), vault.toBytes(), owner.toBytes()], programId)[0];
export const allocationPda = (programId: PublicKey, vault: PublicKey, barrier: PublicKey) =>
  PublicKey.findProgramAddressSync([utf8("alloc"), vault.toBytes(), barrier.toBytes()], programId)[0];
export const marginPda = (programId: PublicKey, owner: PublicKey) => PublicKey.findProgramAddressSync([utf8("margin"), owner.toBytes()], programId)[0];
/** The token account a touched, delegated shield pays into. */
export const marginUsdcPda = (programId: PublicKey, owner: PublicKey) => PublicKey.findProgramAddressSync([utf8("margin_usdc"), owner.toBytes()], programId)[0];
