"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Droplet, LogOut, RotateCcw, Shield, Wallet, X } from "lucide-react";
import { useWallet } from "@/lib/wallet";
import { short } from "@/lib/format";
import { Alerts } from "@/components/Alerts";

const LINKS = [
  ["/", "Positions"],
  ["/shields", "My Shields"],
  ["/markets", "Markets"],
  ["/earn", "Earn"],
  ["/replay", "Replay"],
  ["/stats", "Stats"],
  ["/docs", "Docs"],
] as const;

export function TopBar() {
  const path = usePathname();
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("mousedown", close), document.removeEventListener("keydown", esc));
  }, [menu]);

  async function pick(name: string) {
    setMenu(false);
    try {
      await w.connect(name);
      setNote(`${name} connected. Shield runs on devnet: set the wallet's network to Devnet`);
    } catch (e: any) {
      setNote(e.message);
    }
  }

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
              <div className="wmenu" ref={menuRef}>
                <button className="small ghost addr mono" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} title={w.address}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {w.walletIcon ? <img src={w.walletIcon} alt="" width={16} height={16} /> : <Wallet size={16} strokeWidth={1.5} />}
                  {short(w.address)}
                  {w.mode === "guest" && <span className="tag">Guest</span>}
                  <ChevronDown size={16} strokeWidth={1.5} />
                </button>
                {menu && (
                  <div className="wmenu-pop" role="menu">
                    {w.mode === "connected" ? (
                      <>
                        <div className="wmenu-h">{w.walletName}, on devnet</div>
                        <button className="ghost" role="menuitem" onClick={() => (setMenu(false), void w.disconnect())}>
                          <LogOut size={16} strokeWidth={1.5} />
                          Disconnect, back to the guest wallet
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="wmenu-h">Guest wallet, kept in this browser</div>
                        {w.wallets.length === 0 && <div className="wmenu-empty">No Solana wallet found in this browser. Install Phantom, Solflare or Backpack to use your own</div>}
                        {w.wallets.map((x) => (
                          <button key={x.name} className="ghost" role="menuitem" onClick={() => pick(x.name)}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={x.icon} alt="" width={16} height={16} />
                            Connect {x.name}
                          </button>
                        ))}
                        <button className="ghost" role="menuitem" onClick={() => (setMenu(false), w.newBurner())}>
                          <RotateCcw size={16} strokeWidth={1.5} />
                          Start a new guest wallet
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              <span className="sep" />
              <span className="bal">
                <b>{w.usdc == null ? "…" : w.usdc.toFixed(2)}</b> mUSDC
              </span>
              <span className="bal sol">
                <b>{w.sol == null ? "…" : w.sol.toFixed(3)}</b> SOL
              </span>
              <span className="actions">
                <Alerts />
                <button className="small" onClick={faucet} disabled={busy}>
                  <Droplet size={16} strokeWidth={1.5} />
                  {busy ? "Funding…" : "Faucet"}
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
