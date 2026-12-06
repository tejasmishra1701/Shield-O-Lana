"use client";
// The app starts with no wallet. The user picks one of two ways to sign: a browser wallet connected through the
// Wallet Standard, or a guest wallet, a devnet keypair kept in this browser's local storage and used only once the
// user asks for it. Either way the server builds and sends; the wallet only signs.
import { Buffer } from "buffer";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Wallet } from "@wallet-standard/base";
import { Connected, connectWallet, disconnectWallet, listWallets, onWalletsChange, signWith } from "@/lib/standardWallets";
import { maybeRegisterMockWallet } from "@/lib/mockWallet";

const KEY = "shield.burner.v1";
const WALLET_KEY = "shield.wallet.v1";
/** Set once the user chooses the guest wallet, cleared when they leave it. The key itself stays, so funds are not lost. */
const GUEST_KEY = "shield.guest.v1";

type Ctx = {
  keypair: Keypair | null;
  /** The signing address: the connected wallet's, or the guest wallet's. */
  address: string | null;
  /** "none" until the user connects a browser wallet or chooses the guest wallet. */
  mode: "none" | "guest" | "connected";
  /** False until the saved choice has been read, so nothing flashes "not connected" on a reload. */
  ready: boolean;
  /** Whether this browser already holds a guest wallet from an earlier visit. */
  hasGuest: boolean;
  useGuest: () => void;
  leaveGuest: () => void;
  /** The connect dialog, opened from the top bar or from any action that needs a wallet. */
  connecting: boolean;
  openConnect: () => void;
  closeConnect: () => void;
  walletName: string | null;
  walletIcon: string | null;
  /** Solana wallets found in this browser. */
  wallets: { name: string; icon: string }[];
  connect: (name: string) => Promise<void>;
  disconnect: () => Promise<void>;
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

  const [ready, setReady] = useState(false);
  const [hasGuest, setHasGuest] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // A guest wallet is restored only if the user chose it before; a first visit starts with no wallet at all.
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    setHasGuest(saved != null);
    if (saved && localStorage.getItem(GUEST_KEY) === "1") {
      try {
        setKeypair(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved))));
      } catch {
        localStorage.removeItem(GUEST_KEY);
      }
    }
    setReady(true);
  }, []);

  const useGuest = useCallback(() => {
    const saved = localStorage.getItem(KEY);
    let kp: Keypair | null = null;
    if (saved) {
      try {
        kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved)));
      } catch {
        kp = null;
      }
    }
    if (!kp) {
      kp = Keypair.generate();
      localStorage.setItem(KEY, JSON.stringify(Array.from(kp.secretKey)));
    }
    localStorage.setItem(GUEST_KEY, "1");
    setHasGuest(true);
    setBal({ sol: null, usdc: null });
    setKeypair(kp);
    setConnecting(false);
  }, []);

  const leaveGuest = useCallback(() => {
    localStorage.removeItem(GUEST_KEY);
    setBal({ sol: null, usdc: null });
    setKeypair(null);
  }, []);
  const openConnect = useCallback(() => setConnecting(true), []);
  const closeConnect = useCallback(() => setConnecting(false), []);

  const [ext, setExt] = useState<Connected | null>(null);
  const [found, setFound] = useState<Wallet[]>([]);

  // Wallets announce themselves at any time after load; reconnect quietly to the one used last.
  useEffect(() => {
    maybeRegisterMockWallet();
    let tried = false;
    const sync = () => {
      const list = listWallets();
      setFound(list);
      const last = localStorage.getItem(WALLET_KEY);
      const w = last ? list.find((x) => x.name === last) : null;
      if (w && !tried) {
        tried = true;
        connectWallet(w, true)
          .then((c) => c && setExt(c))
          .catch(() => undefined);
      }
    };
    sync();
    return onWalletsChange(sync);
  }, []);

  const connect = useCallback(async (name: string) => {
    const w = listWallets().find((x) => x.name === name);
    if (!w) throw new Error(`${name} is not available in this browser`);
    const c = await connectWallet(w);
    if (!c) throw new Error("the wallet returned no account");
    localStorage.setItem(WALLET_KEY, name);
    setBal({ sol: null, usdc: null });
    setExt(c);
    setConnecting(false);
  }, []);

  const disconnect = useCallback(async () => {
    if (ext) await disconnectWallet(ext.wallet);
    localStorage.removeItem(WALLET_KEY);
    setBal({ sol: null, usdc: null });
    setExt(null);
  }, [ext]);

  const address = ext ? ext.account.address : (keypair?.publicKey.toBase58() ?? null);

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
      const tx = Transaction.from(Buffer.from(b64, "base64"));
      let signed: string;
      if (ext) {
        // Signatures already on the transaction (the treasury's, for an instant claim) are kept.
        const out = await signWith(ext, tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
        signed = Buffer.from(out).toString("base64");
      } else {
        if (!keypair) throw new Error("wallet not ready");
        tx.partialSign(keypair);
        signed = tx.serialize().toString("base64");
      }
      const { signature } = await api<{ signature: string }>("/api/send", { method: "POST", body: JSON.stringify({ tx: signed }) });
      void refresh();
      return signature;
    },
    [keypair, ext, refresh],
  );

  const signAndSendAll = useCallback(
    async (b64s: string[]) => {
      if (!ext && !keypair) throw new Error("wallet not ready");
      let last = "";
      for (const b64 of b64s) {
        const raw = Buffer.from(b64, "base64");
        let out: Uint8Array;
        if (ext) out = await signWith(ext, raw);
        else {
          const tx = VersionedTransaction.deserialize(raw);
          tx.sign([keypair!]);
          out = tx.serialize();
        }
        const r = await api<{ signature: string }>("/api/send", { method: "POST", body: JSON.stringify({ tx: Buffer.from(out).toString("base64"), versioned: true }) });
        last = r.signature;
      }
      void refresh();
      return last;
    },
    [keypair, ext, refresh],
  );

  const newBurner = useCallback(() => {
    if (!confirm("Start a new guest wallet? This browser will forget the current one, along with its funds and shields.")) return;
    const kp = Keypair.generate();
    localStorage.setItem(KEY, JSON.stringify(Array.from(kp.secretKey)));
    localStorage.setItem(GUEST_KEY, "1");
    setKeypair(kp);
    setBal({ sol: null, usdc: null });
  }, []);

  const wallets = useMemo(() => found.map((w) => ({ name: w.name, icon: w.icon as string })), [found]);
  const value = useMemo<Ctx>(
    () => ({
      keypair,
      address,
      mode: ext ? "connected" : keypair ? "guest" : "none",
      ready,
      hasGuest,
      useGuest,
      leaveGuest,
      connecting,
      openConnect,
      closeConnect,
      walletName: ext?.wallet.name ?? null,
      walletIcon: (ext?.wallet.icon as string | undefined) ?? null,
      wallets,
      connect,
      disconnect,
      ...bal,
      refresh,
      faucet,
      signAndSend,
      signAndSendAll,
      newBurner,
    }),
    [keypair, address, ext, wallets, connect, disconnect, bal, refresh, faucet, signAndSend, signAndSendAll, newBurner, ready, hasGuest, useGuest, leaveGuest, connecting, openConnect, closeConnect],
  );
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet() {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}
