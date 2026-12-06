"use client";
import Link from "next/link";
import { Sheet } from "@/components/Sheet";
import { SkeletonQuote } from "@/components/Skeleton";
import { Rail } from "@/components/Rail";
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

export function ShieldSheet({ position, spot, onClose }: { position: ManualPosition; spot: number; onClose: () => void }) {
  const w = useWallet();
  // A 10-minute Demo window only makes sense when liquidation is within about 1% of spot; otherwise start on Day.
  const near = Math.abs(spot - position.liq) / spot < 0.012;
  const [win, setWin] = useState<Window>(DEMO && near ? "demo" : "day");
  const [share, setShare] = useState<number>(1);
  const [caps, setCaps] = useState<Partial<Record<Window, number>>>({});
  const [quotes, setQuotes] = useState<Partial<Record<Window, Quote | "loading">>>({});
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [toMargin, setToMargin] = useState(false);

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
      const qs = new URLSearchParams({ asset: position.asset, side: position.side, liq: String(position.liq), cover: String(coverFor(wi)), window: wi });
      if (expiry) qs.set("expiry", String(expiry));
      const r = await fetch(`/api/quote?${qs}`, { cache: "no-store" });
      const q: Quote = await r.json();
      if (q.reason === "cover_too_large" && q.maxCover != null && q.maxCover > 0 && caps[wi] !== q.maxCover) {
        setCaps((c) => ({ ...c, [wi]: q.maxCover }));
      }
      return q;
    },
    [position.asset, position.side, position.liq, coverFor, caps],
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
      await api("/api/ensure", { method: "POST", body: JSON.stringify({ asset: position.asset, direction: q.direction, strike: q.strike, expiry: q.expiry }) });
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
        body: JSON.stringify({ owner: w.address, asset: position.asset, side: position.side, liq: position.liq, cover: coverFor(win), window: win, expiry: qq.expiry, toMargin }),
      });
      const sig = await w.signAndSend(r.tx);
      setPhase({ kind: "done", sig });
    } catch (e: any) {
      setPhase({ kind: "error", msg: e.message });
      void loadAll();
    }
  }


  const dirWord = position.side === "long" ? "down" : "up";
  const shown = q && q !== "loading" ? q : null;

  return (
    <Sheet meta={<>{position.asset} {position.side} · {Number(position.leverage.toFixed(1))}x · entry {usd(position.entry)}</>} title={<>{strike ? `Protected ${dirWord} to ${usd(strike)}` : tooClose ? "Too close to liquidation to shield" : "Quoting…"}</>} onClose={onClose}>
        <Rail spot={spot} liq={position.liq} strike={strike ?? null} side={position.side} />

        <div className="tabs">
          {WINDOWS.map((wi) => {
            const x = quotes[wi];
            const qq = x && x !== "loading" ? x : null;
            return (
              <button key={wi} className={`tab ${win === wi ? "on" : ""}`} aria-pressed={win === wi} onClick={() => (setWin(wi), setPhase({ kind: "idle" }))}>
                <span className="t">{LABEL[wi]}</span>
                <span className="s">{qq?.expiry ? localTime(qq.expiry) : x === "loading" ? "…" : "—"}</span>
                <span className="p">
                  {qq?.reason === "too_close"
                    ? "Too close"
                    : qq?.ok && qq.premium != null
                      ? usdc(qq.premium)
                      : qq?.fairPrice != null
                        ? `${pct(qq.fairPrice)} odds`
                        : x === "loading"
                          ? "…"
                          : "—"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="split">
          <span className="secondary">Cover, share of margin</span>
          <div className="seg">
            {SHARES.map((s) => (
              <button key={s} className={share === s ? "on" : ""} aria-pressed={share === s} onClick={() => setShare(s)}>
                {s * 100}%
              </button>
            ))}
          </div>
        </div>

        {!shown ? (
          <SkeletonQuote />
        ) : tooClose ? (
          <div className="msg bad">The strike must sit at least 1% from the current price{win === "demo" ? " (0.05% for Demo)" : ""}</div>
        ) : !shown.ok && shown.reason !== "cover_too_large" ? (
          <div className="msg bad">{shown.error ?? shown.reason ?? "No quote"}</div>
        ) : (
          <>
            <div className="kv">
              <span className="k">Cover</span>
              <span className="v">
                {usdc(coverFor(win))}
                {caps[win] != null && coverFor(win) < position.margin * share ? <span className="warn"> max for this pool</span> : null}
              </span>
              <span className="k">Pool price</span>
              <span className="v">{shown.poolPrice != null ? pct(shown.poolPrice) : "—"}</span>
              <span className="k">Fair price, odds of a touch</span>
              <span className="v">{pct(shown.fairPrice)}</span>
              <span className="k">Premium</span>
              <span className="v big">
                {shown.premium != null ? usdc(shown.premium) : shown.exists === false ? `≈ ${usdc((shown.fairPrice ?? 0) * coverFor(win))}` : "—"}
              </span>
            </div>
            <div className="pays">
              <span className="barrier" />
              If {position.asset} touches <b>{usd(shown.strike)}</b> before <b>{shown.expiry ? localTime(shown.expiry) : "expiry"}</b>, Stave pays you <b>{usdc(coverFor(win))}</b>
            </div>
          </>
        )}

        {ready && phase.kind !== "done" && (
          <label className="check">
            <input type="checkbox" checked={toMargin} onChange={(e) => setToMargin(e.target.checked)} />
            <span>
              Pay it into my margin account at the touch
              <small>Nothing to claim or sign: the cover arrives as collateral within a minute of the touch, before expiry</small>
            </span>
          </label>
        )}

        {phase.kind === "done" ? (
          <div className="msg good">
            Shielded · <a href={explorerTx(phase.sig)} target="_blank" rel="noreferrer">View transaction</a> · <Link href="/shields">My Shields</Link>
          </div>
        ) : shown && shown.ok && shown.exists === false ? (
          <button className="primary wide" onClick={createMarket} disabled={phase.kind === "creating"} aria-busy={phase.kind === "creating"}>
            {phase.kind === "creating" ? "Creating market…" : "Create this market and quote"}
          </button>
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
          <button className="primary wide" onClick={buy} disabled={!ready || phase.kind === "pending"} aria-busy={phase.kind === "pending"}>
            {phase.kind === "pending" ? "Confirming…" : ready ? `Shield for ${usdc((q as Quote).premium!)}` : "Shield"}
          </button>
        )}
        {phase.kind === "error" && <div className="msg bad">{phase.msg}</div>}

        <p className="note">Pays only on a price move to the strike. A liquidation caused by funding, added size, withdrawn margin or losses on other positions pays nothing.</p>
      </Sheet>
  );
}
