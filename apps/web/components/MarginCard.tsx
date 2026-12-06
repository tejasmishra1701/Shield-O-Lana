"use client";
import { useCallback, useEffect, useState } from "react";
import { api, useWallet } from "@/lib/wallet";
import { explorerTx, usdc } from "@/lib/format";

type Margin = { open: boolean; balance: number; restored: number };

/** The wallet's margin account: where a delegated shield pays at the touch. Hidden until one exists. */
export function MarginCard() {
  const w = useWallet();
  const [m, setM] = useState<Margin | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; sig?: string } | null>(null);

  const load = useCallback(async () => {
    if (!w.address) return setM(null);
    const r = await api<Margin>(`/api/margin?owner=${w.address}`).catch(() => null);
    if (r) setM(r);
  }, [w.address]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 8_000);
    return () => clearInterval(t);
  }, [load]);

  async function withdraw() {
    if (!w.address || !m) return;
    setBusy(true);
    setMsg(null);
    try {
      const { tx } = await api<{ tx: string }>("/api/tx/margin", { method: "POST", body: JSON.stringify({ owner: w.address, action: "withdraw", amount: m.balance }) });
      const sig = await w.signAndSend(tx);
      setMsg({ ok: true, text: `Moved ${usdc(m.balance)} to your wallet`, sig });
      await Promise.all([w.refresh(), load()]);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  if (!m?.open) return null;
  return (
    <section className="card">
      <div className="card-h">
        <h2>Margin account</h2>
        {m.balance > 0 && (
          <button className="small" onClick={withdraw} disabled={busy} aria-busy={busy}>
            {busy ? "Confirming…" : "Withdraw to wallet"}
          </button>
        )}
      </div>
      <div className="facts three">
        <div>
          <div className="label">Collateral held</div>
          <div className="value">{usdc(m.balance)}</div>
        </div>
        <div>
          <div className="label">Topped up by shields</div>
          <div className={`value ${m.restored > 0 ? "paid" : ""}`}>{usdc(m.restored)}</div>
        </div>
        <div>
          <div className="label">How it fills</div>
          <div className="value plain">A shield with the top-up on pays here at the touch, before expiry, with nothing to sign</div>
        </div>
      </div>
      {msg && (
        <div className={`msg ${msg.ok ? "good" : "bad"}`} role="status">
          {msg.text}{" "}
          {msg.sig && (
            <a href={explorerTx(msg.sig)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          )}
        </div>
      )}
    </section>
  );
}
