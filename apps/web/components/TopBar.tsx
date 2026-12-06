"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useWallet } from "@/lib/wallet";
import { short } from "@/lib/format";

const LINKS = [
  ["/", "Positions"],
  ["/shields", "My Shields"],
  ["/markets", "Markets"],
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
      <div className="banner">Devnet play money. Phoenix positions are live mainnet data.</div>
      <header className="top">
        <Link href="/" className="brand">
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
              <span title={w.address}>
                Burner <b>{short(w.address)}</b>
              </span>
              <span>
                <b className="num">{w.usdc == null ? "…" : w.usdc.toFixed(2)}</b> mUSDC
              </span>
              <span>
                <b className="num">{w.sol == null ? "…" : w.sol.toFixed(3)}</b> SOL
              </span>
              <button className="small" onClick={faucet} disabled={busy}>
                {busy ? "Funding…" : "Faucet"}
              </button>
              <button className="small" onClick={w.newBurner} title="Start a new burner wallet">
                New
              </button>
            </>
          ) : (
            <span>Loading wallet…</span>
          )}
        </div>
      </header>
      {note && (
        <div className="banner" style={{ background: "#12302a", color: "var(--text)" }} onClick={() => setNote(null)}>
          {note}
        </div>
      )}
    </>
  );
}
