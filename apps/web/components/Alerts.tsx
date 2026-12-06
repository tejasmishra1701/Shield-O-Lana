"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellOff, X } from "lucide-react";
import { shieldAlerts, type AlertRow, type ShieldAlert } from "@shield/sdk";
import { api, useWallet } from "@/lib/wallet";

const ON_KEY = "shield.alerts.v1";
const firedKey = (wallet: string) => `shield.alerts.fired.v1:${wallet}`;
const POLL_MS = 20_000;

/**
 * Watches the wallet's shields from any page and says when one is touched, about to expire, or expired.
 * Always shows a card in the app; with alerts turned on it also raises a browser notification, which
 * reaches the user in another tab or window for as long as Shield stays open somewhere.
 */
export function Alerts() {
  const w = useWallet();
  const [on, setOn] = useState(false);
  const [cards, setCards] = useState<ShieldAlert[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const onRef = useRef(false);
  onRef.current = on;

  useEffect(() => {
    setOn(localStorage.getItem(ON_KEY) === "on" && typeof Notification !== "undefined" && Notification.permission === "granted");
  }, []);

  const check = useCallback(async () => {
    if (!w.address) return;
    const r = await api<{ shields: AlertRow[] }>(`/api/shields?owner=${w.address}`).catch(() => null);
    if (!r) return;
    const stored = localStorage.getItem(firedKey(w.address));
    let fired: string[] = [];
    try {
      fired = stored ? JSON.parse(stored) : [];
    } catch {
      fired = [];
    }
    // The first look at a wallet records what has already happened without replaying it.
    const out = shieldAlerts(r.shields, new Set(fired), Date.now() / 1000, { silent: stored == null });
    localStorage.setItem(firedKey(w.address), JSON.stringify([...out.fired].slice(-500)));
    if (!out.alerts.length) return;
    setCards((c) => [...c, ...out.alerts].slice(-4));
    if (onRef.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
      for (const a of out.alerts) {
        const n = new Notification(a.title, { body: a.body, tag: a.key });
        n.onclick = () => (window.focus(), (window.location.href = "/shields"));
      }
    }
  }, [w.address]);

  useEffect(() => {
    setCards([]);
    void check();
    const t = setInterval(check, POLL_MS);
    return () => clearInterval(t);
  }, [check]);

  async function toggle() {
    setNote(null);
    if (on) {
      localStorage.setItem(ON_KEY, "off");
      setOn(false);
      return;
    }
    if (typeof Notification === "undefined") return setNote("This browser has no notifications. Alerts still show inside Shield");
    const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (p !== "granted") return setNote("Notifications are blocked for this site. Allow them in the browser's site settings, then turn alerts on again");
    localStorage.setItem(ON_KEY, "on");
    setOn(true);
    new Notification("Shield alerts are on", { body: "You will hear when a shield is touched, about to expire, or expired, while Shield is open in a tab" });
  }

  return (
    <>
      <button className="icon ghost" onClick={toggle} aria-pressed={on} aria-label={on ? "Turn browser alerts off" : "Turn browser alerts on"} title={on ? "Browser alerts are on" : "Turn on browser alerts for your shields"}>
        {on ? <Bell size={16} strokeWidth={1.5} /> : <BellOff size={16} strokeWidth={1.5} />}
      </button>
      {(cards.length > 0 || note) && (
        <div className="alerts" role="status" aria-live="polite">
          {note && (
            <div className="alert">
              <span>{note}</span>
              <button className="icon ghost" onClick={() => setNote(null)} aria-label="Dismiss">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
          )}
          {cards.map((a) => (
            <div className={`alert ${a.kind}`} key={a.key}>
              <Link href="/shields" onClick={() => setCards((c) => c.filter((x) => x.key !== a.key))}>
                <b>{a.title}</b>
                <span>{a.body}</span>
              </Link>
              <button className="icon ghost" onClick={() => setCards((c) => c.filter((x) => x.key !== a.key))} aria-label="Dismiss">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
