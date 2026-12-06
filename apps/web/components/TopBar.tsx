"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Droplet, RotateCcw, Shield, Wallet, X } from "lucide-react";
import { useWallet } from "@/lib/wallet";
import { short } from "@/lib/format";

const LINKS = [
  ["/", "Positions"],
  ["/shields", "My Shields"],
  ["/markets", "Markets"],
  ["/replay", "Replay"],
  ["/stats", "Stats"],
] as const;

export function TopBar() {
  const path = usePathname();
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function faucet() {
    setBusy(true);
    setNote(null);
    try {
      setNote(await w.faucet());
    } catch (e: any) {
      setNote(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="strip">Devnet play money. Phoenix positions are live mainnet data</div>
      <header className="top">
        <Link href="/" className="brand">
          <Shield size={18} strokeWidth={1.5} />
          Shield
        </Link>
        <nav className="nav">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className={path === href ? "on" : ""}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="wallet">
          {w.address ? (
            <>
              <span className="addr mono" title={w.address}>
                <Wallet size={16} strokeWidth={1.5} />
                {short(w.address)}
              </span>
              <span className="sep" />
              <span className="bal">
                <b>{w.usdc == null ? "…" : w.usdc.toFixed(2)}</b> mUSDC
              </span>
              <span className="bal sol">
                <b>{w.sol == null ? "…" : w.sol.toFixed(3)}</b> SOL
              </span>
              <span className="actions">
                <button className="small" onClick={faucet} disabled={busy}>
                  <Droplet size={16} strokeWidth={1.5} />
                  {busy ? "Funding…" : "Faucet"}
                </button>
                <button className="icon ghost" onClick={w.newBurner} title="Start a new burner wallet" aria-label="Start a new burner wallet">
                  <RotateCcw size={16} strokeWidth={1.5} />
                </button>
              </span>
            </>
          ) : (
            <span>Loading wallet…</span>
          )}
        </div>
      </header>
      {note && (
        <div className="toast" role="status">
          <span>{note}</span>
          <button className="icon ghost" onClick={() => setNote(null)} aria-label="Dismiss">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      )}
    </>
  );
}
