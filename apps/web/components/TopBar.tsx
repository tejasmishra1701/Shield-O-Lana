"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, Droplet, LogOut, RotateCcw, Wallet, X } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ConnectSheet } from "@/components/ConnectSheet";
import { useInstall } from "@/lib/pwa";
import { Logo } from "@/components/Logo";
import { BRAND } from "@/lib/brand";
import { useWallet } from "@/lib/wallet";
import { amount, short } from "@/lib/format";
import { Alerts } from "@/components/Alerts";

const LINKS = [
  ["/positions", "Positions"],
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
  const install = useInstall();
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
      setNote(`${name} connected. ${BRAND} runs on devnet: set the wallet's network to Devnet`);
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
      <div className="strip" role="note">Devnet play money. Phoenix positions are live mainnet data</div>
      <header className={`top ${w.address ? "" : "signed-out"}`}>
        <Link href="/" className="brand" translate="no">
          <Logo />
          {BRAND}
        </Link>
        <nav className="nav" aria-label="Main">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className={path === href ? "on" : ""} aria-current={path === href ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="wallet">
          {!w.ready ? (
            <span className="skel" role="status" aria-label="Loading wallet…" />
          ) : w.address ? (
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
                    {install && (
                      <button className="ghost" role="menuitem" onClick={() => (setMenu(false), void install())}>
                        <Download size={16} strokeWidth={1.5} />
                        Install {BRAND} on this device
                      </button>
                    )}
                    {w.mode === "connected" ? (
                      <>
                        <div className="wmenu-h">{w.walletName}, on devnet</div>
                        <button className="ghost" role="menuitem" onClick={() => (setMenu(false), void w.disconnect())}>
                          <LogOut size={16} strokeWidth={1.5} />
                          Disconnect
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="wmenu-h">Guest wallet, kept in this browser</div>
                        {w.wallets.map((x) => (
                          <button key={x.name} className="ghost" role="menuitem" onClick={() => pick(x.name)}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={x.icon} alt="" width={16} height={16} />
                            Connect {x.name} instead
                          </button>
                        ))}
                        <button className="ghost" role="menuitem" onClick={() => (setMenu(false), w.newBurner())}>
                          <RotateCcw size={16} strokeWidth={1.5} />
                          Start a new guest wallet
                        </button>
                        <button className="ghost" role="menuitem" onClick={() => (setMenu(false), w.leaveGuest())}>
                          <LogOut size={16} strokeWidth={1.5} />
                          Sign out of the guest wallet
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              <span className="sep" />
              <span className="bal">
                <b className="settle" key={w.usdc ?? -1}>{w.usdc == null ? "…" : amount(w.usdc)}</b> mUSDC
              </span>
              <span className="bal sol">
                <b>{w.sol == null ? "…" : amount(w.sol, 3)}</b> SOL
              </span>
              <span className="actions">
                <ThemeToggle />
                <Alerts />
                <button className="small" onClick={faucet} disabled={busy} aria-busy={busy}>
                  <Droplet size={16} strokeWidth={1.5} />
                  {busy ? "Funding…" : "Faucet"}
                </button>
              </span>
            </>
          ) : (
            <span className="actions">
              <ThemeToggle />
              <button className="small primary" onClick={w.openConnect}>
                <Wallet size={16} strokeWidth={1.5} />
                Connect wallet
              </button>
            </span>
          )}
        </div>
      </header>
      {w.connecting && <ConnectSheet onNote={setNote} />}
      {note && (
        <div className="toast" role="status" aria-live="polite">
          <span>{note}</span>
          <button className="icon ghost" onClick={() => setNote(null)} aria-label="Dismiss">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      )}
    </>
  );
}
