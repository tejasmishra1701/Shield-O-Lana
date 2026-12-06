"use client";
import { useCallback, useEffect, useState } from "react";
import { api, useWallet } from "@/lib/wallet";
import { countdown, explorerTx, localTime, usd, usdc } from "@/lib/format";

type Row = {
  shield: string;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  status: "Open" | "Touched" | "ResolvedYes" | "ResolvedNo";
  touchPrice: number | null;
  touchTime: number | null;
  cover: number;
  premium: number;
  claimed: boolean;
  yes: number;
  poolPrice: number | null;
};

type State = "Active" | "Touched" | "Claimable" | "Claimed" | "Expired" | "Awaiting resolution";

function stateOf(r: Row, now: number): State {
  if (r.status === "ResolvedYes") return r.claimed ? "Claimed" : "Claimable";
  if (r.status === "ResolvedNo") return "Expired";
  if (r.status === "Touched") return now > r.expiryTs ? "Awaiting resolution" : "Touched";
  return now > r.expiryTs ? "Awaiting resolution" : "Active";
}

const PILL: Record<State, string> = { Active: "", Touched: "good", Claimable: "good", Claimed: "", Expired: "bad", "Awaiting resolution": "warn" };

export default function Shields() {
  const w = useWallet();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [now, setNow] = useState(Date.now() / 1000);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; sig?: string } | null>(null);

  const load = useCallback(async () => {
    if (!w.address) return;
    const r = await api<{ shields: Row[] }>(`/api/shields?owner=${w.address}`).catch(() => null);
    if (r) setRows(r.shields);
  }, [w.address]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 8_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1_000);
    return () => clearInterval(t);
  }, []);

  async function claim(r: Row) {
    setBusy(r.shield);
    setMsg(null);
    try {
      const before = w.usdc ?? 0;
      const { tx } = await api<{ tx: string }>("/api/tx/claim", { method: "POST", body: JSON.stringify({ owner: w.address, shield: r.shield }) });
      const sig = await w.signAndSend(tx);
      setMsg({ ok: true, text: `Claimed ${usdc(r.yes)} (balance was ${usdc(before)}).`, sig });
      await load();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <main>
      <h1>My Shields</h1>
      <p className="sub">Shields held by this burner wallet. A touched shield pays 1 USDC per share after expiry.</p>
      {msg && (
        <div className={`msg ${msg.ok ? "good" : "bad"}`} style={{ marginBottom: 16 }}>
          {msg.text} {msg.sig && <a href={explorerTx(msg.sig)} target="_blank" rel="noreferrer">View transaction</a>}
        </div>
      )}
      <div className="card">
        {rows == null ? (
          <p className="muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="muted">No shields yet. Shield a position from the Positions page.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Shield</th>
                <th>Cover</th>
                <th>State</th>
                <th>Details</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const s = stateOf(r, now);
                return (
                  <tr key={r.shield}>
                    <td>
                      Protected {r.direction === "below" ? "down" : "up"} to <b>{usd(r.strike)}</b>
                      <div className="caption">
                        expires {localTime(r.expiryTs)} · premium {usdc(r.premium)}
                      </div>
                    </td>
                    {/* Pays 1 USDC per YES share held; the recorded cover is the swap's guaranteed minimum. */}
                    <td className="num">{usdc(r.yes > 0 ? r.yes : r.cover)}</td>
                    <td>
                      <span className={`pill ${PILL[s]}`}>{s}</span>
                    </td>
                    <td className="caption">
                      {s === "Active" && (
                        <>
                          {countdown(r.expiryTs, now)} left · worth {usdc(r.poolPrice != null ? r.yes * r.poolPrice : null)} now
                        </>
                      )}
                      {s === "Touched" && (
                        <>
                          Touched at {usd(r.touchPrice)}, {r.touchTime ? localTime(r.touchTime) : ""} · pays {usdc(r.yes)} in {countdown(r.expiryTs, now)}
                        </>
                      )}
                      {s === "Awaiting resolution" &&
                        (r.status === "Touched" ? `Touched at ${usd(r.touchPrice)}. The keeper resolves it within a minute.` : "No touch so far. Late proofs are accepted for 10 minutes after expiry.")}
                      {s === "Claimable" && <>Touched at {usd(r.touchPrice)}. Claim {usdc(r.yes)}.</>}
                      {s === "Claimed" && <>Paid out.</>}
                      {s === "Expired" && <>No touch.</>}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {s === "Claimable" && (
                        <button className="primary small" onClick={() => claim(r)} disabled={busy === r.shield}>
                          {busy === r.shield ? "Claiming…" : `Claim ${usdc(r.yes)}`}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
