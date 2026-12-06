"use client";
// Browser wallets through the Wallet Standard (Phantom, Solflare, Backpack and others register themselves).
// Shield only ever asks a wallet to sign; sending goes through /api/send on devnet.
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

const CONNECT = "standard:connect";
const DISCONNECT = "standard:disconnect";
const SIGN = "solana:signTransaction";
export const DEVNET = "solana:devnet";

export type Connected = { wallet: Wallet; account: WalletAccount };

/** Wallets in this browser that can connect and sign Solana transactions. */
export function listWallets(): Wallet[] {
  return getWallets()
    .get()
    .filter((w) => CONNECT in w.features && SIGN in w.features);
}

export function onWalletsChange(cb: () => void): () => void {
  const w = getWallets();
  const off = [w.on("register", cb), w.on("unregister", cb)];
  return () => off.forEach((f) => f());
}

export async function connectWallet(wallet: Wallet, silent = false): Promise<Connected | null> {
  const r = await (wallet.features[CONNECT] as any).connect(silent ? { silent: true } : undefined);
  const account: WalletAccount | undefined = (r?.accounts ?? wallet.accounts)[0];
  return account ? { wallet, account } : null;
}

export async function disconnectWallet(wallet: Wallet) {
  await (wallet.features[DISCONNECT] as any)?.disconnect?.().catch(() => undefined);
}

/** Signs one serialized transaction (legacy or versioned) and returns it serialized, other signatures kept. */
export async function signWith(c: Connected, transaction: Uint8Array): Promise<Uint8Array> {
  const [out] = await (c.wallet.features[SIGN] as any).signTransaction({ account: c.account, transaction, chain: DEVNET });
  return out.signedTransaction as Uint8Array;
}
