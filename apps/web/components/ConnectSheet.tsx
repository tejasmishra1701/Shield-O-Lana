"use client";
import { useState } from "react";
import { ChevronRight, UserRound } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { useWallet } from "@/lib/wallet";
import { BRAND } from "@/lib/brand";

/** The one place a wallet is chosen: a browser wallet, or a guest wallet the user asks for. Nothing is created until they do. */
export function ConnectSheet({ onNote }: { onNote: (text: string) => void }) {
  const w = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function pick(name: string) {
    setBusy(name);
    setErr(null);
    try {
      await w.connect(name);
      onNote(`${name} connected. ${BRAND} runs on devnet: set the wallet's network to Devnet`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet meta="Solana devnet" title="Connect a wallet" onClose={w.closeConnect}>
      <div className="choices">
        {w.wallets.map((x) => (
          <button key={x.name} className="choice" onClick={() => pick(x.name)} disabled={busy != null} aria-busy={busy === x.name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={x.icon} alt="" width={32} height={32} />
            <span className="choice-t">
              <b>{x.name}</b>
              <span>Found in this browser</span>
            </span>
            <ChevronRight size={16} strokeWidth={1.5} aria-hidden />
          </button>
        ))}
        {w.wallets.length === 0 && <p className="note">No Solana wallet found in this browser. Install Phantom, Solflare or Backpack to use your own, or carry on with a guest wallet</p>}
        <button className="choice" onClick={w.useGuest} disabled={busy != null}>
          <span className="choice-i" aria-hidden>
            <UserRound size={16} strokeWidth={1.5} />
          </span>
          <span className="choice-t">
            <b>{w.hasGuest ? "Continue with your guest wallet" : "Use a guest wallet"}</b>
            <span>{w.hasGuest ? "The one this browser made before, with its funds and shields" : "A devnet wallet made and kept in this browser. No extension, no sign-up"}</span>
          </span>
          <ChevronRight size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
      {err && (
        <div className="msg bad" role="alert">
          {err}
        </div>
      )}
      <p className="note">Everything here is devnet play money. {BRAND} never asks for a recovery phrase and never signs on mainnet</p>
    </Sheet>
  );
}
