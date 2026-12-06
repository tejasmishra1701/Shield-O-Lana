"use client";
import { useCallback, useEffect, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { api, useWallet } from "@/lib/wallet";
import { countdown, explorerTx, localTime, pct, usd, usdc } from "@/lib/format";

type Phase = "open" | "closed" | "active" | "settling" | "settled";
type Series = {
  id: number;
  expiryTs: number;
  closeTs: number;
  settleTs: number;
  phase: Phase;
  deposits: number;
  deployed: number;
  idle: number;
  openPools: number;
  finalAssets: number;
  result: number | null;
  pools: { market: string; deployed: number; asset: string; direction: "below" | "above" | null; strike: number | null; status: string | null }[];
  position: { shares: number; value: number } | null;
};
type Msg = { ok: boolean; text: string; sig?: string };

const LABEL: Record<Phase, string> = { open: "Taking deposits", closed: "Closed, not deployed", active: "Underwriting", settling: "Settling", settled: "Settled" };
const TONE: Record<Phase, string> = { open: "live", closed: "", active: "warn", settling: "warn", settled: "" };
const AMOUNTS = [10, 50, 100] as const;
const day = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

/** The underwriting vault: one deposit spread over every pool of a day's ladder. */
export function VaultPanel({ now }: { now: number }) {
  const w = useWallet();
  const [series, setSeries] = useState<Series[] | null>(null);
  const [target, setTarget] = useState<Series | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ series: Series[] }>(`/api/vault${w.address ? `?owner=${w.address}` : ""}`).catch(() => null);
    if (r) setSeries(r.series);
  }, [w.address]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  async function withdraw(s: Series) {
    if (!w.address) return;
    setBusy(s.id);
    setMsg(null);
    try {
      const { tx } = await api<{ tx: string }>("/api/tx/vault", { method: "POST", body: JSON.stringify({ owner: w.address, id: s.id, action: "withdraw" }) });
      const sig = await w.signAndSend(tx);
      setMsg({ ok: true, text: `Withdrew ${usdc(s.position?.value)} from the ${day(s.expiryTs)} series`, sig });
      await Promise.all([w.refresh(), load()]);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  if (!series) return null;
  const open = series.find((s) => s.phase === "open") ?? null;
  const listed = series.filter((s) => s !== open && (s.position || s.deployed > 0)).slice(0, 6);
  const mine = open?.position ?? null;

  return (
    <section className="card">
      <div className="card-h">
        <h2>
          Vault{open && <span className="count">Series for {day(open.expiryTs)}</span>}
        </h2>
        {open && (
          <button className="small primary" onClick={() => (setMsg(null), setTarget(open))}>
            Deposit
          </button>
        )}
      </div>
      <p className="vault-lede">
        One deposit underwrites every pool in a day&apos;s ladder. When deposits close the series is spread evenly over that day&apos;s pools, and the program lets the capital go nowhere else. It comes back when
        the pools resolve: with the premiums if prices stay away from the strikes, less the cover paid if they touch
      </p>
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
      {open ? (
        <div className="facts">
          <div>
            <div className="label">Deposited so far</div>
            <div className="value">{usdc(open.deposits)}</div>
          </div>
          <div>
            <div className="label">Deposits close in</div>
            <div className="value">{countdown(open.closeTs, now)}</div>
          </div>
          <div>
            <div className="label">Underwrites pools expiring</div>
            <div className="value">{localTime(open.expiryTs)}</div>
          </div>
          <div>
            <div className="label">Your deposit</div>
            <div className="value">{mine ? usdc(mine.shares) : "—"}</div>
            {mine && (
              <button className="small ghost vault-out" onClick={() => withdraw(open)} disabled={busy === open.id} aria-busy={busy === open.id}>
                {busy === open.id ? "Confirming…" : "Take it back"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="muted">The next series opens for deposits within a minute</p>
      )}
      {listed.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Series</th>
              <th>State</th>
              <th className="r">Deposits</th>
              <th className="r">Result</th>
              <th className="r">Yours</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {listed.map((s) => {
              const touched = s.pools.filter((p) => p.status === "Touched" || p.status === "ResolvedYes").length;
              const canLeave = s.position && (s.phase === "settled" || s.phase === "closed");
              return (
                <tr key={s.id}>
                  <td>
                    <span className="mono">{day(s.expiryTs)}</span>
                    <div className="caption">
                      {s.phase === "active" && `${s.pools.length} pool${s.pools.length === 1 ? "" : "s"}${touched ? `, ${touched} touched` : ""} · settles in ${countdown(s.settleTs, now)}`}
                      {s.phase === "settling" && `Waiting for ${s.openPools} pool${s.openPools === 1 ? "" : "s"} to resolve`}
                      {s.phase === "settled" && `Settled ${localTime(s.settleTs)}`}
                      {s.phase === "closed" && "Closed before any pool was funded: deposits leave at par"}
                    </div>
                  </td>
                  <td>
                    <span className={`state ${TONE[s.phase]}`}>{LABEL[s.phase]}</span>
                  </td>
                  <td className="num r secondary">{usdc(s.deposits)}</td>
                  <td className={`num r ${s.result == null ? "secondary" : s.result >= 0 ? "good" : "bad"}`}>{s.result == null ? "—" : `${s.result >= 0 ? "+" : ""}${pct(s.result, 2)}`}</td>
                  <td className="num r">{s.position ? usdc(s.position.value) : "—"}</td>
                  <td className="r">
                    {canLeave && (
                      <button className="small" onClick={() => withdraw(s)} disabled={busy === s.id} aria-busy={busy === s.id}>
                        {busy === s.id ? "Confirming…" : "Withdraw"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {target && <VaultSheet series={target} now={now} onClose={() => setTarget(null)} onDone={() => void Promise.all([w.refresh(), load()])} />}
    </section>
  );
}

type Step = { kind: "idle" } | { kind: "pending" } | { kind: "done"; sig: string } | { kind: "error"; msg: string };

function VaultSheet({ series, now, onClose, onDone }: { series: Series; now: number; onClose: () => void; onDone: () => void }) {
  const w = useWallet();
  const [amount, setAmount] = useState<number>(50);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const low = w.usdc != null && w.usdc < amount;

  async function send() {
    if (!w.address) return;
    setStep({ kind: "pending" });
    try {
      const { tx } = await api<{ tx: string }>("/api/tx/vault", { method: "POST", body: JSON.stringify({ owner: w.address, id: series.id, action: "deposit", amount }) });
      const sig = await w.signAndSend(tx);
      setStep({ kind: "done", sig });
      onDone();
    } catch (e: any) {
      setStep({ kind: "error", msg: e.message });
    }
  }

  return (
    <Sheet meta={<>Deposits close in {countdown(series.closeTs, now)}</>} title={<>Vault series for {day(series.expiryTs)}</>} onClose={onClose}>
      <div className="split">
        <span className="secondary">Deposit, USDC</span>
        <div className="seg">
          {AMOUNTS.map((a) => (
            <button key={a} className={amount === a ? "on" : ""} aria-pressed={amount === a} onClick={() => (setAmount(a), setStep({ kind: "idle" }))}>
              {a}
            </button>
          ))}
        </div>
      </div>
      <div className="kv">
        <span className="k">In the series so far</span>
        <span className="v">{usdc(series.deposits)}</span>
        <span className="k">Goes to work</span>
        <span className="v">{localTime(series.closeTs)}</span>
        <span className="k">Settles</span>
        <span className="v">{localTime(series.settleTs)}</span>
        <span className="k">You deposit</span>
        <span className="v big">{usdc(amount)}</span>
      </div>
      <div className="pays">
        <span className="barrier" />
        Until deposits close you can take the full <b>{usdc(amount)}</b> back. After that it underwrites the day&apos;s shields and is locked until the series settles, when you receive your share of what the pools return
      </div>
      {step.kind === "done" ? (
        <div className="msg good">
          Deposited ·{" "}
          <a href={explorerTx(step.sig)} target="_blank" rel="noreferrer">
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
        <button className="primary wide" onClick={send} disabled={step.kind === "pending"} aria-busy={step.kind === "pending"}>
          {step.kind === "pending" ? "Confirming…" : `Deposit ${usdc(amount)}`}
        </button>
      )}
      {step.kind === "error" && <div className="msg bad">{step.msg}</div>}
      <p className="note">A touch costs the vault its share of the cover: a series can settle below what was deposited. In a test on devnet an untouched pool returned 100.7 for every 100, a touched one 84.8</p>
    </Sheet>
  );
}
