"use client";
import { useCallback, useEffect, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SkeletonQuote } from "@/components/Skeleton";
import { api, useWallet } from "@/lib/wallet";
import { amount as fmt, explorerTx, localTime, pct, usd, usdc } from "@/lib/format";

export type TradeTarget = {
  market: string;
  /** SOL when omitted. */
  asset?: string;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  /** Sell mode: the shares held, sold in full or in part. */
  sell?: { side: "yes" | "no"; amount: number };
};

type Mode = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";
type Quote = { ok: true; input: number; output: number; feeUsdc: number; poolPrice: number };
type Phase = { kind: "idle" } | { kind: "pending" } | { kind: "done"; sig: string } | { kind: "error"; msg: string };

const AMOUNTS = [1, 5, 20] as const;
const PORTIONS = [0.25, 0.5, 1] as const;

/** Trade one barrier market: back a touch (YES), back no touch (NO), or sell YES back to the pool. */
export function TradeSheet({ target, onClose, onDone }: { target: TradeTarget; onClose: () => void; onDone?: () => void }) {
  const w = useWallet();
  const selling = target.sell != null;
  const held = target.sell?.amount ?? 0;
  const sellSide = target.sell?.side === "no" ? "NO" : "YES";
  const [mode, setMode] = useState<Mode>(selling ? (target.sell!.side === "no" ? "noToUsdc" : "yesToUsdc") : "usdcToNo");
  const [amount, setAmount] = useState<number>(selling ? held : 5);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ market: target.market, direction: mode, amount: String(amount) });
      setQuote(await api<Quote>(`/api/swap-quote?${qs}`));
      setErr(null);
    } catch (e: any) {
      setQuote(null);
      setErr(e.message);
    }
  }, [target.market, mode, amount]);

  useEffect(() => {
    if (phase.kind !== "idle") return;
    setQuote(null);
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load, phase.kind]);

  async function send() {
    if (!w.address || !quote) return;
    setPhase({ kind: "pending" });
    try {
      const r = await api<{ tx: string }>("/api/tx/swap", { method: "POST", body: JSON.stringify({ owner: w.address, market: target.market, direction: mode, amount }) });
      const sig = await w.signAndSend(r.tx);
      setPhase({ kind: "done", sig });
      onDone?.();
    } catch (e: any) {
      setPhase({ kind: "error", msg: e.message });
    }
  }

  const asset = target.asset ?? "SOL";
  const touchWord = target.direction === "below" ? "falls to" : "rises to";
  const lowBalance = !selling && w.usdc != null && w.usdc < amount;
  const perShare = quote && quote.output > 0 ? (selling ? quote.output / quote.input : quote.input / quote.output) : null;

  return (
    <Sheet meta={<>Expires {localTime(target.expiryTs)}</>} title={<>{selling ? (sellSide === "YES" ? "Sell this cover" : "Sell NO") : "Trade"}: {asset} {touchWord} {usd(target.strike)}</>} onClose={onClose}>

        {!selling && (
          <div className="tabs">
            <button className={`tab ${mode === "usdcToNo" ? "on" : ""}`} aria-pressed={mode === "usdcToNo"} onClick={() => (setMode("usdcToNo"), setPhase({ kind: "idle" }))}>
              <span className="t">No touch</span>
              <span className="s">Buy NO. Pays 1 USDC a share if {asset} never reaches {usd(target.strike)}</span>
            </button>
            <button className={`tab ${mode === "usdcToYes" ? "on" : ""}`} aria-pressed={mode === "usdcToYes"} onClick={() => (setMode("usdcToYes"), setPhase({ kind: "idle" }))}>
              <span className="t">Touch</span>
              <span className="s">Buy YES. Pays 1 USDC a share if {asset} reaches {usd(target.strike)}</span>
            </button>
          </div>
        )}

        <div className="split">
          <span className="secondary">{selling ? "Shares to sell" : "Spend, USDC"}</span>
          <div className="seg">
            {selling
              ? PORTIONS.map((p) => {
                  const a = Math.floor(held * p * 1e6) / 1e6;
                  return (
                    <button key={p} className={amount === a ? "on" : ""} aria-pressed={amount === a} onClick={() => (setAmount(a), setPhase({ kind: "idle" }))}>
                      {p * 100}%
                    </button>
                  );
                })
              : AMOUNTS.map((a) => (
                  <button key={a} className={amount === a ? "on" : ""} aria-pressed={amount === a} onClick={() => (setAmount(a), setPhase({ kind: "idle" }))}>
                    {a}
                  </button>
                ))}
          </div>
        </div>

        {err ? (
          <div className="msg bad">{err}</div>
        ) : !quote ? (
          <SkeletonQuote />
        ) : (
          <>
            <div className="kv">
              <span className="k">Pool price of a touch</span>
              <span className="v">{pct(quote.poolPrice)}</span>
              <span className="k">{selling ? "You sell" : "You pay"}</span>
              <span className="v">{selling ? `${fmt(quote.input)} ${sellSide}` : usdc(quote.input)}</span>
              <span className="k">Pool fee, 2%</span>
              <span className="v">{usdc(quote.feeUsdc)}</span>
              <span className="k">You receive</span>
              <span className="v big">{selling ? usdc(quote.output) : `${fmt(quote.output)} ${mode === "usdcToYes" ? "YES" : "NO"}`}</span>
            </div>
            <div className="pays">
              <span className="barrier" />
              {selling ? (
                <>
                  You get <b>{usd(perShare)}</b> a share now and give up the payout of <b>{usdc(quote.input)}</b> if {asset} {sellSide === "YES" ? "touches" : "does not touch"} <b>{usd(target.strike)}</b>
                </>
              ) : mode === "usdcToNo" ? (
                <>
                  Pays <b>{usdc(quote.output)}</b> if {asset} does not touch <b>{usd(target.strike)}</b> before expiry. You are selling protection at <b>{usd(perShare)}</b> a share
                </>
              ) : (
                <>
                  Pays <b>{usdc(quote.output)}</b> if {asset} touches <b>{usd(target.strike)}</b> before expiry
                </>
              )}
            </div>
          </>
        )}

        {phase.kind === "done" ? (
          <div className="msg good">
            {selling ? "Sold" : "Bought"} ·{" "}
            <a href={explorerTx(phase.sig)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          </div>
        ) : !w.address ? (
          <button className="primary wide" onClick={w.openConnect}>
            Connect a wallet to continue
          </button>
        ) : lowBalance ? (
          <>
            <div className="msg bad">Balance too low: you hold {usdc(w.usdc)}</div>
            <button className="wide" onClick={() => w.faucet().catch(() => undefined)}>
              Get mUSDC from the faucet
            </button>
          </>
        ) : (
          <button className="primary wide" onClick={send} disabled={!quote || phase.kind === "pending"} aria-busy={phase.kind === "pending"}>
            {phase.kind === "pending" ? "Confirming…" : !quote ? (selling ? "Sell" : "Buy") : selling ? `Sell for ${usdc(quote.output)}` : `Buy ${mode === "usdcToYes" ? "YES" : "NO"} for ${usdc(quote.input)}`}
          </button>
        )}
        {phase.kind === "error" && <div className="msg bad">{phase.msg}</div>}
        {!selling && <p className="note">Shares pay at resolution, after expiry and the 10-minute proof window. They appear under Your trades on the Markets page, where you can sell or claim them</p>}
      </Sheet>
  );
}
