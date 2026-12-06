"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Window } from "@shield/sdk";
import { ManualPosition } from "@/lib/positions";
import { api, useWallet } from "@/lib/wallet";
import { explorerTx, localTime, pct, usd, usdc } from "@/lib/format";

const DEMO = process.env.NEXT_PUBLIC_ENABLE_DEMO === "true";
const WINDOWS: Window[] = DEMO ? ["demo", "day", "week"] : ["day", "week"];
const LABEL: Record<Window, string> = { demo: "Demo · 10 min", day: "Day", week: "Week" };
const SHARES = [0.25, 0.5, 1] as const;

type Quote = {
  ok: boolean;
  reason?: string;
  error?: string;
  exists?: boolean;
  strike?: number;
  direction?: "below" | "above";
  expiry?: number;
  fairPrice?: number;
  poolPrice?: number | null;
  premium?: number | null;
  fee?: number | null;
  amountIn?: number | null;
  minOutput?: number | null;
  maxCover?: number;
  cover?: number;
};

type Phase = { kind: "idle" } | { kind: "creating" } | { kind: "pending" } | { kind: "done"; sig: string } | { kind: "error"; msg: string };

export function ShieldSheet({ position, onClose }: { position: ManualPosition; onClose: () => void }) {
  const w = useWallet();
  const [win, setWin] = useState<Window>(WINDOWS[0]);
  const [share, setShare] = useState<number>(1);
  const [caps, setCaps] = useState<Partial<Record<Window, number>>>({});
  const [quotes, setQuotes] = useState<Partial<Record<Window, Quote | "loading">>>({});
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  const coverFor = useCallback(
    (wi: Window) => {
      const want = position.margin * share;
      const cap = caps[wi];
      return Math.max(0.01, Math.floor((cap != null ? Math.min(want, cap) : want) * 100) / 100);
    },
    [position.margin, share, caps],
  );

  const fetchQuote = useCallback(
    async (wi: Window, expiry?: number): Promise<Quote> => {
      const qs = new URLSearchParams({ asset: "SOL", side: position.side, liq: String(position.liq), cover: String(coverFor(wi)), window: wi });
      if (expiry) qs.set("expiry", String(expiry));
      const r = await fetch(`/api/quote?${qs}`, { cache: "no-store" });
      const q: Quote = await r.json();
      if (q.reason === "cover_too_large" && q.maxCover != null && q.maxCover > 0 && caps[wi] !== q.maxCover) {
        setCaps((c) => ({ ...c, [wi]: q.maxCover }));
      }
      return q;
    },
    [position.side, position.liq, coverFor, caps],
  );

  const loadAll = useCallback(async () => {
    setQuotes((q) => Object.fromEntries(WINDOWS.map((wi) => [wi, q[wi] ?? "loading"])));
    const entries = await Promise.all(WINDOWS.map(async (wi) => [wi, await fetchQuote(wi).catch((e) => ({ ok: false, error: e.message }) as Quote)] as const));
    setQuotes(Object.fromEntries(entries));
  }, [fetchQuote]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Quotes go stale as the pool tapers and spot moves; refresh while the sheet is idle.
  useEffect(() => {
    if (phase.kind !== "idle") return;
    const t = setInterval(() => void loadAll(), 15_000);
    return () => clearInterval(t);
  }, [loadAll, phase.kind]);

  const q = quotes[win];
  const ready = q && q !== "loading" && q.ok && q.exists && q.premium != null;
  const anyStrike = useMemo(() => WINDOWS.map((wi) => quotes[wi]).find((x) => x && x !== "loading" && x.strike) as Quote | undefined, [quotes]);
  const strike = q && q !== "loading" && q.strike ? q.strike : anyStrike?.strike;
  const tooClose = q && q !== "loading" && q.reason === "too_close";
  const lowBalance = ready && w.usdc != null && w.usdc < (q as Quote).premium!;

  async function createMarket() {
    if (!q || q === "loading") return;
    setPhase({ kind: "creating" });
    try {
      await api("/api/ensure", { method: "POST", body: JSON.stringify({ direction: q.direction, strike: q.strike, expiry: q.expiry }) });
      const fresh = await fetchQuote(win, q.expiry);
      setQuotes((x) => ({ ...x, [win]: fresh }));
      setPhase({ kind: "idle" });
    } catch (e: any) {
      setPhase({ kind: "error", msg: `Could not create the market: ${e.message}` });
    }
  }

  async function buy() {
    if (!ready || !w.address) return;
    const qq = q as Quote;
    setPhase({ kind: "pending" });
    try {
      const r = await api<{ tx: string }>("/api/tx/buy", {
        method: "POST",
        body: JSON.stringify({ owner: w.address, side: position.side, liq: position.liq, cover: coverFor(win), window: win, expiry: qq.expiry }),
      });
      const sig = await w.signAndSend(r.tx);
      setPhase({ kind: "done", sig });
    } catch (e: any) {
      setPhase({ kind: "error", msg: e.message });
      void loadAll();
    }
  }

  const dirWord = position.side === "long" ? "down" : "up";

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="muted">
            SOL {position.side} · {position.leverage}x · entry {usd(position.entry)} · liquidation {usd(position.liq)}
          </span>
          <button className="small" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="promise">{strike ? `Protected ${dirWord} to ${usd(strike)}` : tooClose ? "Too close to liquidation to shield" : "Quoting…"}</div>

        <div className="tabs">
          {WINDOWS.map((wi) => {
            const x = quotes[wi];
            const qq = x && x !== "loading" ? x : null;
            return (
              <button key={wi} className={`tab ${win === wi ? "on" : ""}`} onClick={() => (setWin(wi), setPhase({ kind: "idle" }))}>
                <div className="t">{LABEL[wi]}</div>
                <div className="s">{qq?.expiry ? localTime(qq.expiry) : x === "loading" ? "…" : "—"}</div>
                <div className="s">
                  {qq?.reason === "too_close"
                    ? "Too close"
                    : qq?.ok && qq.premium != null
                      ? `${usdc(qq.premium)} · odds ${pct(qq.fairPrice)}`
                      : qq?.fairPrice != null
                        ? `odds of a touch ${pct(qq.fairPrice)}`
                        : x === "loading"
                          ? "…"
                          : "—"}
                </div>
              </button>
            );
          })}
        </div>

        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="muted">Cover</span>
          <div className="seg">
            {SHARES.map((s) => (
              <button key={s} className={share === s ? "on" : ""} onClick={() => setShare(s)}>
                {s * 100}%
              </button>
            ))}
          </div>
        </div>

        {q === "loading" || !q ? (
          <p className="muted">Getting a quote…</p>
        ) : tooClose ? (
          <div className="msg bad">Too close to liquidation to shield. The strike must sit at least 1% from the current price{win === "demo" ? " (0.05% for Demo)" : ""}.</div>
        ) : !q.ok && q.reason !== "cover_too_large" ? (
          <div className="msg bad">{q.error ?? q.reason ?? "No quote"}</div>
        ) : (
          <div className="kv">
            <span className="k">Cover</span>
            <span className="num">
              {usdc(coverFor(win))}
              {caps[win] != null && coverFor(win) < position.margin * share ? <span className="warn"> (max for this pool)</span> : null}
            </span>
            <span className="k">Premium</span>
            <span className="num">{q.premium != null ? usdc(q.premium) : q.exists === false ? `≈ ${usdc((q.fairPrice ?? 0) * coverFor(win))}` : "—"}</span>
            <span className="k">Pool price</span>
            <span className="num">{q.poolPrice != null ? pct(q.poolPrice) : "—"}</span>
            <span className="k">Fair price (odds of a touch)</span>
            <span className="num">{pct(q.fairPrice)}</span>
            <span className="k">Pays</span>
            <span>
              If SOL touches <b>{usd(q.strike)}</b> before <b>{q.expiry ? localTime(q.expiry) : "expiry"}</b>, Shield pays you <b>{usdc(coverFor(win))}</b>.
            </span>
          </div>
        )}

        <div className="note">Pays only on a price move to the strike. A liquidation caused by funding, added size, withdrawn margin or losses on other positions pays nothing.</div>

        {phase.kind === "done" ? (
          <div className="msg good">
            Shielded. <a href={explorerTx(phase.sig)} target="_blank" rel="noreferrer">View transaction</a> · <Link href="/shields">My Shields</Link>
          </div>
        ) : q && q !== "loading" && q.ok && q.exists === false ? (
          <button className="primary wide" onClick={createMarket} disabled={phase.kind === "creating"}>
            {phase.kind === "creating" ? "Creating market…" : "Create this market and quote"}
          </button>
        ) : lowBalance ? (
          <>
            <div className="msg bad">Balance too low: you hold {usdc(w.usdc)}.</div>
            <button className="wide" onClick={() => w.faucet().catch(() => undefined)}>
              Get mUSDC from the faucet
            </button>
          </>
        ) : (
          <button className="primary wide" onClick={buy} disabled={!ready || phase.kind === "pending"}>
            {phase.kind === "pending" ? "Confirming…" : ready ? `Shield for ${usdc((q as Quote).premium!)}` : "Shield"}
          </button>
        )}
        {phase.kind === "error" && <div className="msg bad">{phase.msg}</div>}
      </div>
    </div>
  );
}
