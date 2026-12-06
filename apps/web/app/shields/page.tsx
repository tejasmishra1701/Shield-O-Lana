"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BASIS_BUFFER } from "@shield/sdk";
import { api, useWallet } from "@/lib/wallet";
import { countdown, explorerTx, localTime, usd, usdc } from "@/lib/format";
import { ProveButton } from "@/components/ProveButton";
import { TradeSheet, TradeTarget } from "@/components/TradeSheet";
import { SkeletonTable } from "@/components/Skeleton";
import { MarginCard } from "@/components/MarginCard";

type Row = {
  shield: string;
  barrierMarket: string;
  asset?: string;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  status: "Open" | "Touched" | "ResolvedYes" | "ResolvedNo";
  touchPrice: number | null;
  touchTime: number | null;
  cover: number;
  premium: number;
  claimed: boolean;
  toMargin?: boolean;
  paidToMargin?: boolean;
  yes: number;
  poolPrice: number | null;
};

type State = "Active" | "Touched" | "Claimable" | "Claimed" | "Expired" | "Awaiting resolution" | "Sold";

function stateOf(r: Row, now: number): State {
  // Claimed covers both paths: at the touch (instant claim) and after resolution.
  if (r.claimed) return "Claimed";
  // The cover was sold back to the pool before it paid.
  if (r.yes < 0.000001 && !r.claimed && r.status !== "ResolvedNo") return "Sold";
  if (r.status === "ResolvedYes") return r.claimed ? "Claimed" : "Claimable";
  if (r.status === "ResolvedNo") return "Expired";
  if (r.status === "Touched") return now > r.expiryTs ? "Awaiting resolution" : "Touched";
  return now > r.expiryTs ? "Awaiting resolution" : "Active";
}

/** Opens the shield sheet for the same protection again: the liquidation price that maps back to this strike. */
function renewHref(r: Row): string {
  const long = r.direction === "below";
  const liq = long ? r.strike / (1 + BASIS_BUFFER) : r.strike / (1 - BASIS_BUFFER);
  const q = new URLSearchParams({ side: long ? "long" : "short", liq: liq.toFixed(6), margin: String(Math.max(1, Math.round(r.cover))) });
  if (r.asset && r.asset !== "SOL") q.set("asset", r.asset);
  return `/positions?${q}`;
}

const TONE: Record<State, string> = { Active: "live", Touched: "good", Claimable: "good", Claimed: "", Expired: "bad", "Awaiting resolution": "warn", Sold: "" };

export default function Shields() {
  const w = useWallet();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [now, setNow] = useState(Date.now() / 1000);
  const [busy, setBusy] = useState<string | null>(null);
  const [sell, setSell] = useState<TradeTarget | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; sig?: string } | null>(null);

  const load = useCallback(async () => {
    if (!w.address) return setRows(null);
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

  /** Paid at the touch: the treasury supplies the worthless NO side and each YES + NO pair redeems for 1 USDC. */
  async function claimNow(r: Row) {
    setBusy(r.shield);
    setMsg(null);
    try {
      const q = await api<{ tx: string; amount: number; full: boolean }>("/api/tx/instant-claim", { method: "POST", body: JSON.stringify({ owner: w.address, shield: r.shield }) });
      const sig = await w.signAndSend(q.tx);
      setMsg({ ok: true, text: `Paid ${usdc(q.amount)} at the touch, without waiting for expiry.${q.full ? "" : " The rest pays at expiry."}`, sig });
      await load();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  const active = rows?.filter((r) => ["Active", "Awaiting resolution"].includes(stateOf(r, now))) ?? [];
  const held = active.reduce((s, r) => s + (r.yes > 0 ? r.yes : r.cover), 0);
  const claimable = rows?.filter((r) => ["Claimable", "Touched"].includes(stateOf(r, now))).reduce((s, r) => s + r.yes, 0) ?? 0;
  const paid = rows?.reduce((s, r) => s + r.premium, 0) ?? 0;
  const received = rows?.filter((r) => r.claimed).reduce((s, r) => s + r.cover, 0) ?? 0;

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>My Shields</h1>
          <p className="sub">Shields held by this wallet. A touched shield pays 1 USDC per share, claimable from the moment of the touch</p>
        </div>
      </div>
      {msg && (
        <div className={`msg banner ${msg.ok ? "good" : "bad"}`} role="status">
          {msg.text} {msg.sig && <a href={explorerTx(msg.sig)} target="_blank" rel="noreferrer">View transaction</a>}
        </div>
      )}
      <div className="stack">
        <div className="stats four">
          <div className="stat">
            <div className="label">Cover in force</div>
            <div className="value">{usdc(held)}</div>
            <div className="meta">{active.length} open {active.length === 1 ? "shield" : "shields"}</div>
          </div>
          <div className="stat">
            <div className="label">Ready to claim</div>
            <div className={`value ${claimable > 0 ? "good" : ""}`}>{usdc(claimable)}</div>
            <div className="meta">From touched shields, payable now</div>
          </div>
          <div className="stat">
            <div className="label">Premiums paid</div>
            <div className="value">{usdc(paid)}</div>
            <div className="meta">Across {rows?.length ?? 0} {rows?.length === 1 ? "shield" : "shields"}</div>
          </div>
          <div className="stat">
            <div className="label">Paid to you</div>
            <div className={`value ${received > 0 ? "good" : ""}`}>{usdc(received)}</div>
            <div className="meta">From shields that were touched</div>
          </div>
        </div>
        <MarginCard />
        <section className="card">
          {w.ready && !w.address ? (
            <div className="empty">
              Connect a wallet to see its shields
              <div className="caption">Shields are held by a wallet, so there is nothing to list until one is connected</div>
              <button className="primary" onClick={w.openConnect}>
                Connect wallet
              </button>
            </div>
          ) : rows == null ? (
            <SkeletonTable rows={3} />
          ) : rows.length === 0 ? (
            <div className="empty">
              No shields yet
              <div className="caption">Shield a position from the Positions page</div>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Shield</th>
                  <th className="r">Cover</th>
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
                        <span className="barrier" />
                        {r.asset ?? "SOL"} protected {r.direction === "below" ? "down" : "up"} to <span className="mono">{usd(r.strike)}</span>
                        <div className="caption">
                          Expires {localTime(r.expiryTs)} · premium <span className="mono">{usdc(r.premium)}</span>
                        </div>
                      </td>
                      {/* Pays 1 USDC per YES share held; the recorded cover is the swap's guaranteed minimum. */}
                      <td className="num r">{usdc(!r.claimed && r.yes > 0 ? r.yes : r.cover)}</td>
                      <td>
                        <span className={`state ${TONE[s]}`}>{s}</span>
                      </td>
                      <td className="secondary">
                        {s === "Active" && (
                          <>
                            <span className="mono">{countdown(r.expiryTs, now)}</span> left · worth <span className="mono">{usdc(r.poolPrice != null ? r.yes * r.poolPrice : null)}</span> now{r.toMargin ? " · pays into your margin account" : ""}
                          </>
                        )}
                        {s === "Touched" && (
                          <>
                            Touched at <span className="mono">{usd(r.touchPrice)}</span>, {r.touchTime ? localTime(r.touchTime) : ""} · {r.toMargin ? "on its way to your margin account" : "claim now, no need to wait for expiry"}
                          </>
                        )}
                        {s === "Awaiting resolution" &&
                          (r.status === "Touched" ? `Touched at ${usd(r.touchPrice)}. The keeper resolves it within a minute` : "No touch so far. Late proofs are accepted for 10 minutes after expiry")}
                        {s === "Claimable" && <>Touched at <span className="mono">{usd(r.touchPrice)}</span></>}
                        {s === "Claimed" && <>{r.paidToMargin ? "Paid into your margin account at the touch" : "Paid out"}</>}
                        {s === "Expired" && <>{r.asset ?? "SOL"} did not touch the strike</>}
                        {s === "Sold" && <>Sold back to the pool before expiry</>}
                      </td>
                      <td className="r">
                        <div className="row-actions">
                        {(s === "Active" || (s === "Awaiting resolution" && r.status === "Open")) && <ProveButton market={r.barrierMarket} onResult={(m) => (setMsg(m), void load())} />}
                        {s === "Active" && r.expiryTs - now > 30 && (
                          <button className="small" onClick={() => setSell({ market: r.barrierMarket, asset: r.asset, direction: r.direction, strike: r.strike, expiryTs: r.expiryTs, sell: { side: "yes", amount: r.yes } })}>
                            Sell
                          </button>
                        )}
                        {(s === "Touched" || (s === "Awaiting resolution" && r.status === "Touched")) && !r.toMargin && (
                          <button className="primary small" onClick={() => claimNow(r)} disabled={busy === r.shield} aria-busy={busy === r.shield}>
                            {busy === r.shield ? "Claiming…" : `Claim ${usdc(r.yes)} now`}
                          </button>
                        )}
                        {(s === "Expired" || s === "Claimed") && (
                          <Link className="button small" href={renewHref(r)}>
                            Renew
                          </Link>
                        )}
                        {s === "Claimable" && (
                          <button className="primary small" onClick={() => claim(r)} disabled={busy === r.shield} aria-busy={busy === r.shield}>
                            {busy === r.shield ? "Claiming…" : `Claim ${usdc(r.yes)}`}
                          </button>
                        )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {sell && <TradeSheet target={sell} onClose={() => (setSell(null), void load())} onDone={() => void w.refresh()} />}
    </main>
  );
}
