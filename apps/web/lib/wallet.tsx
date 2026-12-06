"use client";
// Burner wallet: a devnet keypair kept in this browser's local storage, funded by the faucet.
import { Buffer } from "buffer";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const KEY = "shield.burner.v1";

type Ctx = {
  keypair: Keypair | null;
  address: string | null;
  sol: number | null;
  usdc: number | null;
  refresh: () => Promise<void>;
  faucet: () => Promise<string>;
  signAndSend: (b64: string) => Promise<string>;
  /** Signs and sends versioned transactions one after another; returns the last signature. */
  signAndSendAll: (b64s: string[]) => Promise<string>;
  newBurner: () => void;
};

const WalletCtx = createContext<Ctx | null>(null);

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body?.error) throw Object.assign(new Error(body?.error ?? `request failed (${r.status})`), { body, status: r.status });
  return body as T;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [bal, setBal] = useState<{ sol: number | null; usdc: number | null }>({ sol: null, usdc: null });

  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    let kp: Keypair;
    if (saved) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved)));
    else {
      kp = Keypair.generate();
      localStorage.setItem(KEY, JSON.stringify(Array.from(kp.secretKey)));
    }
    setKeypair(kp);
  }, []);

  const address = keypair?.publicKey.toBase58() ?? null;

  const refresh = useCallback(async () => {
    if (!address) return;
    const b = await api<{ sol: number; usdc: number }>(`/api/balance?owner=${address}`).catch(() => null);
    if (b) setBal(b);
  }, [address]);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  const faucet = useCallback(async () => {
    const r = await api<any>("/api/faucet", { method: "POST", body: JSON.stringify({ wallet: address }) });
    await new Promise((x) => setTimeout(x, 1500));
    await refresh();
    const src = r.musdc?.source ? `mUSDC from the ${r.musdc.source}` : `no mUSDC (${r.musdc?.error ?? "unknown"})`;
    return `${src}${r.sol?.sig ? ", plus SOL for fees" : ""}`;
  }, [address, refresh]);

  const signAndSend = useCallback(
    async (b64: string) => {
      if (!keypair) throw new Error("wallet not ready");
      const tx = Transaction.from(Buffer.from(b64, "base64"));
      tx.partialSign(keypair);
      const { signature } = await api<{ signature: string }>("/api/send", { method: "POST", body: JSON.stringify({ tx: tx.serialize().toString("base64") }) });
      void refresh();
      return signature;
    },
    [keypair, refresh],
  );

  const signAndSendAll = useCallback(
    async (b64s: string[]) => {
      if (!keypair) throw new Error("wallet not ready");
      let last = "";
      for (const b64 of b64s) {
        const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
        tx.sign([keypair]);
        const r = await api<{ signature: string }>("/api/send", { method: "POST", body: JSON.stringify({ tx: Buffer.from(tx.serialize()).toString("base64"), versioned: true }) });
        last = r.signature;
      }
      void refresh();
      return last;
    },
    [keypair, refresh],
  );

  const newBurner = useCallback(() => {
    if (!confirm("Start a new burner wallet? This browser will forget the current one, along with its funds and shields.")) return;
    const kp = Keypair.generate();
    localStorage.setItem(KEY, JSON.stringify(Array.from(kp.secretKey)));
    setKeypair(kp);
    setBal({ sol: null, usdc: null });
  }, []);

  const value = useMemo(() => ({ keypair, address, ...bal, refresh, faucet, signAndSend, signAndSendAll, newBurner }), [keypair, address, bal, refresh, faucet, signAndSend, signAndSendAll, newBurner]);
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet() {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}
