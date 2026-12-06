"use client";
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { SkeletonTable } from "@/components/Skeleton";
import { VaultPanel } from "@/components/VaultPanel";
import { api, useWallet } from "@/lib/wallet";
import { countdown, explorerTx, localTime, pct, usd, usdc } from "@/lib/format";

type Position = { deposited: number; share: number; yes: number; no: number; value: number; ifTouch: number; ifNoTouch: number };
type Pool = {
  market: string;
  asset?: string;
  pmMarket: string;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  status: string;
  open: boolean;
  poolPrice: number | null;
  fairPrice: number | null;
  depth: number | null;
  reserveYes: number | null;
  reserveNo: number | null;
  shieldCount: number;
  totalCover: number;
  position: Position | null;
};
type Msg = { ok: boolean; text: string; sig?: string };

const AMOUNTS = [5, 20, 50] as const;

export default function Earn() {
  const w = useWallet();
  const [data, setData] = useState<{ spot: number; pools: Pool[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [target, setTarget] = useState<Pool | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);

  const load = useCallback(async () => {
    try {
      setData(await api(`/api/pools${w.address ? `?owner=${w.address}` : ""}`));
      setErr(null);
    } catch (e: any) {
      setErr(e.message);
    }
  }, [w.address]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 20_000);
    const c = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => (clearInterval(t), clearInterval(c));
  }, [load]);

  async function withdraw(p: Pool) {
    if (!w.address) return;
    setBusy(p.market);
    setMsg(null);
    try {
      const body = { owner: w.address, pmMarket: p.pmMarket };
      const out = await api<{ tx: string }>("/api/tx/lp", { method: "POST", body: JSON.stringify({ ...body, action: "withdraw" }) });
      let sig = await w.signAndSend(out.tx);
      // Liquidity comes out as YES and NO. Matched pairs turn straight back into USDC.
      const pair = await api<{ tx: string | null }>("/api/tx/lp", { method: "POST", body: JSON.stringify({ ...body, action: "redeem" }) });
      if (pair.tx) sig = await w.signAndSend(pair.tx);
      await Promise.all([w.refresh(), load()]);
      setMsg({ ok: true, text: `Withdrawn from the ${p.asset ?? "SOL"} ${usd(p.strike)} pool. Any unmatched YES or NO is under Your trades on the Markets page`, sig });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  const mine = data?.pools.filter((p) => p.position) ?? [];
  const open = data?.pools.filter((p) => p.open) ?? [];
  const groups = [...new Set(open.map((p) => `${p.asset ?? "SOL"}:${p.expiryTs}`))];
  const total = mine.reduce((s, p) => s + p.position!.value, 0);
  const deposited = mine.reduce((s, p) => s + p.position!.deposited, 0);

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Earn</h1>
          <p className="sub">Underwrite the shields: put USDC into the vault for a whole day's ladder, or into a single pool. You keep the premiums if the price stays away from the strike, and pay the cover if it touches</p>
        </div>
        {data && (
          <div className="figure">
            <div className="label">SOL · Pyth</div>
            <div className="value settle" key={usd(data.spot)}>{usd(data.spot)}</div>
          </div>
        )}
      </div>
      {!data && (err ? <div className="msg banner bad" role="alert">{err}</div> : <section className="card"><SkeletonTable rows={6} /></section>)}
      {msg && (
        <div className={`msg banner ${msg.ok ? "good" : "bad"}`} role="status">
          {msg.text}{" "}
          {msg.sig && (
            <a href={explorerTx(msg.sig)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          )}
        </div>
      )}

      {data && (
        <div className="stack">
          <div className="stats">
            <div className="stat">
              <div className="label">Your liquidity</div>
              <div className="value">{usdc(total)}</div>
              <div className="meta">Worth now, at pool prices</div>
            </div>
            <div className="stat">
              <div className="label">Deposited</div>
              <div className="value">{usdc(deposited)}</div>
              <div className="meta">
                Across {mine.length} pool{mine.length === 1 ? "" : "s"}
              </div>
            </div>
            <div className="stat">
              <div className="label">Open pools</div>
              <div className="value">{open.length}</div>
              <div className="meta">{usdc(open.reduce((s, p) => s + (p.depth ?? 0), 0))} underwriting</div>
            </div>
          </div>

          <VaultPanel now={now} />

          {mine.length > 0 && (
            <section className="card">
              <div className="card-h">
                <h2>
                  Your liquidity<span className="count">{mine.length}</span>
                </h2>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Pool</th>
                    <th className="r">Deposited</th>
                    <th className="r">Worth now</th>
                    <th className="r">If touched</th>
                    <th className="r">If not touched</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {mine.map((p) => (
                    <tr key={p.market}>
                      <td>
                        <Strike p={p} />
                        <div className="caption">{p.status === "Open" ? `${countdown(p.expiryTs, now)} left · ${pct(p.position!.share)} of the pool` : p.status === "Touched" ? "Touched" : p.status === "ResolvedYes" ? "Ended: touched" : "Ended: not touched"}</div>
                      </td>
                      <td className="num r secondary">{usdc(p.position!.deposited)}</td>
                      <td className="num r">{usdc(p.position!.value)}</td>
                      <td className="num r secondary">{usdc(p.position!.ifTouch)}</td>
                      <td className="num r secondary">{usdc(p.position!.ifNoTouch)}</td>
                      <td className="r">
                        <button className="small" onClick={() => withdraw(p)} disabled={busy === p.market} aria-busy={busy === p.market}>
                          {busy === p.market ? "Confirming…" : p.status.startsWith("Resolved") ? "Collect" : "Withdraw"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {groups.length === 0 && (
            <section className="card">
              <p className="muted">No pool is open for deposits right now. New pools open with each day&apos;s ladder</p>
            </section>
          )}
          {groups.map((g) => {
            const [a, ts] = g.split(":");
            const e = Number(ts);
            return (
            <section className="card" key={g}>
              <div className="card-h">
                <h2>
                  {a} pools expiring {localTime(e)}
                  <span className="count">{countdown(e, now)} left</span>
                </h2>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Strike</th>
                    <th className="r">Odds of a touch</th>
                    <th className="r">Pool size</th>
                    <th className="r">Shields sold</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {open
                    .filter((p) => p.expiryTs === e && (p.asset ?? "SOL") === a)
                    .map((p) => (
                      <tr key={p.market}>
                        <td>
                          <Strike p={p} />
                        </td>
                        <td className="num r">{pct(p.poolPrice)}</td>
                        <td className="num r secondary">{usdc(p.depth)}</td>
                        <td className="num r secondary">{p.shieldCount > 0 ? `${p.shieldCount} · ${usdc(p.totalCover)}` : "—"}</td>
                        <td className="r">
                          <button className="small" onClick={() => (setMsg(null), setTarget(p))}>
                            Deposit
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </section>
            );
          })}
        </div>
      )}
      {target && <DepositSheet pool={target} onClose={() => setTarget(null)} onDone={() => void Promise.all([w.refresh(), load()])} />}
    </main>
  );
}

function Strike({ p }: { p: Pool }) {
  return (
    <span className="dir">
      {p.direction === "below" ? <ArrowDown size={16} strokeWidth={1.5} /> : <ArrowUp size={16} strokeWidth={1.5} />}
      <span className="mono">
        {p.asset ?? "SOL"} {usd(p.strike)}
      </span>
      <span className="caption">{p.direction === "below" ? "touch from above" : "touch from below"}</span>
    </span>
  );
}

type Phase = { kind: "idle" } | { kind: "pending" } | { kind: "done"; sig: string } | { kind: "error"; msg: string };

function DepositSheet({ pool, onClose, onDone }: { pool: Pool; onClose: () => void; onDone: () => void }) {
  const w = useWallet();
  const [amount, setAmount] = useState<number>(20);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const low = w.usdc != null && w.usdc < amount;
  // A deposit mints equal YES and NO and the pool keeps them in its own ratio, so the larger reserve sets the share.
  const side = pool.reserveYes != null && pool.reserveNo != null ? Math.max(pool.reserveYes, pool.reserveNo) : null;
  const share = side != null ? amount / (side + amount) : null;
  const touchWord = pool.direction === "below" ? "falls to" : "rises to";

  async function send() {
    if (!w.address) return;
    setPhase({ kind: "pending" });
    try {
      const r = await api<{ tx: string }>("/api/tx/lp", { method: "POST", body: JSON.stringify({ owner: w.address, pmMarket: pool.pmMarket, action: "deposit", amount }) });
      const sig = await w.signAndSend(r.tx);
      setPhase({ kind: "done", sig });
      onDone();
    } catch (e: any) {
      setPhase({ kind: "error", msg: e.message });
    }
  }

  return (
    <Sheet meta={<>Expires {localTime(pool.expiryTs)}</>} title={<>Underwrite: {pool.asset ?? "SOL"} {touchWord} {usd(pool.strike)}</>} onClose={onClose}>

        <div className="split">
          <span className="secondary">Deposit, USDC</span>
          <div className="seg">
            {AMOUNTS.map((a) => (
              <button key={a} className={amount === a ? "on" : ""} aria-pressed={amount === a} onClick={() => (setAmount(a), setPhase({ kind: "idle" }))}>
                {a}
              </button>
            ))}
          </div>
        </div>

        <div className="kv">
          <span className="k">Odds of a touch, pool price</span>
          <span className="v">{pct(pool.poolPrice)}</span>
          <span className="k">Pool size now</span>
          <span className="v">{usdc(pool.depth)}</span>
          <span className="k">Your share after the deposit</span>
          <span className="v">{share != null ? `≈ ${pct(share)}` : "—"}</span>
          <span className="k">You deposit</span>
          <span className="v big">{usdc(amount)}</span>
        </div>
        <div className="pays">
          <span className="barrier" />
          You start level: about <b>{usdc(amount)}</b> comes back whichever way this ends. Each shield the pool sells after that pays you its premium if {pool.asset ?? "SOL"} stays away from <b>{usd(pool.strike)}</b>, and costs you your share of the cover if it touches
        </div>

        {phase.kind === "done" ? (
          <div className="msg good">
            Deposited ·{" "}
            <a href={explorerTx(phase.sig)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          </div>
        ) : !w.address ? (
          <button className="primary wide" onClick={w.openConnect}>
            Connect a wallet to continue
          </button>
        ) : low ? (
          <>
            <div className="msg bad">Balance too low: you hold {usdc(w.usdc)}</div>
            <button className="wide" onClick={() => w.faucet().catch(() => undefined)}>
              Get mUSDC from the faucet
            </button>
          </>
        ) : (
          <button className="primary wide" onClick={send} disabled={phase.kind === "pending"} aria-busy={phase.kind === "pending"}>
            {phase.kind === "pending" ? "Confirming…" : `Deposit ${usdc(amount)}`}
          </button>
        )}
        {phase.kind === "error" && <div className="msg bad">{phase.msg}</div>}
        <p className="note">Withdraw at any time before expiry. Liquidity comes back as YES and NO shares; matched pairs convert to USDC at 1 each, and the rest can be sold or held to resolution</p>
      </Sheet>
  );
}
