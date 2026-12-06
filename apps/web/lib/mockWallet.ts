"use client";
// A Wallet Standard wallet backed by a throwaway keypair, registered only on a local development host with
// ?mockWallet=1. It lets the connect-wallet path be tested in a browser that has no wallet extension.
import { Keypair, VersionedTransaction } from "@solana/web3.js";

const FLAG = "shield.mockWallet";

export function maybeRegisterMockWallet() {
  if (typeof window === "undefined") return;
  if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) return;
  if (new URLSearchParams(window.location.search).get("mockWallet") === "1") sessionStorage.setItem(FLAG, sessionStorage.getItem(FLAG) ?? JSON.stringify(Array.from(Keypair.generate().secretKey)));
  const saved = sessionStorage.getItem(FLAG);
  if (!saved || (window as any).__shieldMockWallet) return;
  (window as any).__shieldMockWallet = true;

  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved)));
  const account = { address: kp.publicKey.toBase58(), publicKey: kp.publicKey.toBytes(), chains: ["solana:devnet"], features: ["solana:signTransaction"] };
  let accounts: (typeof account)[] = [];
  const wallet = {
    version: "1.0.0",
    name: "Mock Wallet (local test)",
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNiAxNiI+PHJlY3Qgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiByeD0iNCIgZmlsbD0iIzRmY2ZhZSIvPjwvc3ZnPg==",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": { version: "1.0.0", connect: async () => ((accounts = [account]), { accounts }) },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => void (accounts = []) },
      "standard:events": { version: "1.0.0", on: () => () => undefined },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: ["legacy", 0],
        signTransaction: async (...inputs: { transaction: Uint8Array }[]) =>
          inputs.map(({ transaction }) => {
            // Legacy transactions deserialize here too, and signatures already present are kept.
            const tx = VersionedTransaction.deserialize(transaction);
            tx.sign([kp]);
            return { signedTransaction: tx.serialize() };
          }),
      },
    },
  };
  const register = (api: { register: (w: unknown) => void }) => api.register(wallet);
  const event = new Event("wallet-standard:register-wallet");
  Object.defineProperty(event, "detail", { value: register });
  window.dispatchEvent(event);
  window.addEventListener("wallet-standard:app-ready", (e: any) => register(e.detail));
}
