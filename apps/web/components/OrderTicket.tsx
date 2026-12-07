"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ASSETS, estimateLiquidation, type Asset, type Side, type Window } from "@shield/sdk";
import { api, useWallet } from "@/lib/wallet";
import { explorerTx, localTime, usd, usdc } from "@/lib/format";
import { BRAND } from "@/lib/brand";

/** Shield::venue for cover bought inside an order ticket. */
const VENUE_TICKET = 2;
const KEY = "stave.venue.v1";
const LEVERAGE = [5, 10, 20];
/** Demo only: at 75x liquidation sits about 0.33% from entry, so a 10-minute shield is likely touched while you watch. */
const DEMO_LEVERAGE = 75;
const DEMO = process.env.NEXT_PUBLIC_ENABLE_DEMO === "true";
const WINDOWS: Window[] = DEMO ? ["demo", "day", "week"] : ["day", "week"];
const WINDOW_LABEL: Record<Window, string> = { demo: "10 min", day: "Day", week: "Week" };

export type VenueOrder = {
  id: string;
  asset: Asset;
  side: Side;
  entry: number;
  leverage: number;
  margin: number;
  liq: number;
  createdAt: number;
  /** The shield bought with the order, when there is one. */
  shield?: string;
  strike?: number;
  expiry?: number;
  cover?: number;
  premium?: number;
  toMargin?: boolean;
};

export function loadOrders(): VenueOrder[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}
export const saveOrders = (o: VenueOrder[]) => localStorage.setItem(KEY, JSON.stringify(o));

type Quote = {
  ok: boolean;
  reason?: string;
  error?: string;
  exists?: boolean;
  strike?: number;
  direction?: "below" | "above";
  expiry?: number;
  fairPrice?: number;
  premium?: number | null;
  maxCover?: number;
};
type Phase = { kind: "idle" } | { kind: "working"; text: string } | { kind: "done"; sig: string | null } | { kind: "error"; msg: string };

/**
 * A perp order ticket with the shield built in: one checkbox adds the cover, one signature places both.
 * The perp order is simulated; the shield, the delegation and the margin top-up are devnet transactions.
 */
export function OrderTicket({ onPlaced }: { onPlaced?: () => void }) {
  const w = useWallet();
  const [asset, setAsset] = useState<Asset>("SOL");
  const [side, setSide] = useState<Side>("long");
  const [margin, setMargin] = useState("10");
  const [leverage, setLeverage] = useState<number>(10);
  const [protect, setProtect] = useState(true);
  const [toMargin, setToMargin] = useState(true);
  const [win, setWin] = useState<Window>("day");
  const [spots, setSpots] = useState<Partial<Record<Asset, number>> | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [cap, setCap] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  useEffect(() => {
    const load = () =>
      api<{ spots: Record<Asset, number> }>("/api/markets")
        .then((r) => setSpots(r.spots))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  const entry = spots?.[asset] ?? null;
  const m = Number(margin);
  const valid = Number.isFinite(m) && m >= 1;
  const liq = entry != null ? estimateLiquidation(side, entry, leverage) : null;
  const cover = valid ? Math.max(0.01, Math.floor((cap != null ? Math.min(m, cap) : m) * 100) / 100) : 0;
  // Re-quote when the order changes, not on every price tick: the strike sits on a grid.
  const liqKey = liq != null ? liq.toPrecision(4) : null;

  const fetchQuote = useCallback(
    async (expiry?: number): Promise<Quote | null> => {
      if (liq == null || !valid) return null;
      const qs = new URLSearchParams({ asset, side, liq: String(liq), cover: String(cover), window: win });
      if (expiry) qs.set("expiry", String(expiry));
      const q: Quote = await fetch(`/api/quote?${qs}`, { cache: "no-store" }).then((r) => r.json());
      if (q.reason === "cover_too_large" && q.maxCover != null && q.maxCover > 0 && cap !== q.maxCover) setCap(q.maxCover);
      return q;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [asset, side, liqKey, cover, win, valid, cap],
  );

  useEffect(() => setCap(null), [asset, side, leverage, win, margin]);
  useEffect(() => {
    if (!protect || phase.kind === "working") return;
    let live = true;
    const run = () =>
      fetchQuote()
        .then((q) => live && setQuote(q))
        .catch(() => undefined);
    setQuote(null);
    void run();
    const t = setInterval(run, 15_000);
    return () => ((live = false), clearInterval(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchQuote, protect]);

  const premium = protect && quote?.ok ? (quote.premium ?? (quote.exists === false ? (quote.fairPrice ?? 0) * cover : null)) : null;
  const tooClose = protect && quote?.reason === "too_close";
  const low = w.usdc != null && premium != null && w.usdc < premium;
  const canShield = protect && quote?.ok && !tooClose;
  const size = valid && entry != null ? (m * leverage) / entry : null;

  async function place() {
    if (!valid || entry == null || liq == null) return;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const order: VenueOrder = { id, asset, side, entry, leverage, margin: m, liq, createdAt: Math.floor(Date.now() / 1000) };
    try {
      let sig: string | null = null;
      if (canShield && w.address) {
        let q = quote!;
        if (q.exists === false) {
          setPhase({ kind: "working", text: "Opening the market…" });
          await api("/api/ensure", { method: "POST", body: JSON.stringify({ asset, direction: q.direction, strike: q.strike, expiry: q.expiry }) });
          q = (await fetchQuote(q.expiry)) ?? q;
          if (!q.ok || !q.exists) throw new Error(q.error ?? q.reason ?? "no quote for this market yet, try again");
        }
        setPhase({ kind: "working", text: "Confirming…" });
        const r = await api<{ tx: string; shield: string; quote: Quote & { cover?: number } }>("/api/tx/buy", {
          method: "POST",
          body: JSON.stringify({ owner: w.address, asset, side, liq, cover, window: win, expiry: q.expiry, toMargin, venue: VENUE_TICKET, ref: id }),
        });
        sig = await w.signAndSend(r.tx);
        Object.assign(order, { shield: r.shield, strike: r.quote.strike, expiry: r.quote.expiry, cover, premium: r.quote.premium ?? undefined, toMargin });
      }
      saveOrders([order, ...loadOrders()]);
      setPhase({ kind: "done", sig });
      void w.refresh();
      onPlaced?.();
    } catch (e: any) {
      setPhase({ kind: "error", msg: e.message });
    }
  }

  const strikeWord = useMemo(() => (side === "long" ? "falls to" : "rises to"), [side]);
  const working = phase.kind === "working";

  return (
    <section className="card ticket">
      <div className="card-h">
        <h2>
          {asset}-PERP<span className="count">{entry != null ? usd(entry) : "…"}</span>
        </h2>
        <div className="seg" role="group" aria-label="Market">
          {ASSETS.map((a) => (
            <button key={a} className={asset === a ? "on" : ""} aria-pressed={asset === a} onClick={() => (setAsset(a), setPhase({ kind: "idle" }))}>
              {a}
            </button>
          ))}
        </div>
      </div>

      <div className="tabs two">
        <button className={`tab ${side === "long" ? "on" : ""}`} aria-pressed={side === "long"} onClick={() => (setSide("long"), setPhase({ kind: "idle" }))}>
          <span className="t">Long</span>
        </button>
        <button className={`tab ${side === "short" ? "on" : ""}`} aria-pressed={side === "short"} onClick={() => (setSide("short"), setPhase({ kind: "idle" }))}>
          <span className="t">Short</span>
        </button>
      </div>

      <div className="ticket-row">
        <label>
          Margin, USDC
          <input name="margin" autoComplete="off" inputMode="decimal" value={margin} onChange={(e) => (setMargin(e.target.value), setPhase({ kind: "idle" }))} />
        </label>
        <div className="ticket-lev">
          <span>Leverage</span>
          <div className="seg">
            {(DEMO && win === "demo" ? [...LEVERAGE, DEMO_LEVERAGE] : LEVERAGE).map((l) => (
              <button key={l} className={leverage === l ? "on" : ""} aria-pressed={leverage === l} onClick={() => (setLeverage(l), setPhase({ kind: "idle" }))}>
                {l}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="kv">
        <span className="k">Size</span>
        <span className="v">{size != null ? `${size.toFixed(asset === "SOL" ? 2 : 4)} ${asset}` : "—"}</span>
        <span className="k">Entry, mark price</span>
        <span className="v">{usd(entry)}</span>
        <span className="k">Liquidation price</span>
        <span className="v">{usd(liq)}</span>
      </div>

      <div className={`ticket-shield ${protect ? "on" : ""}`}>
        <label className="check">
          <input type="checkbox" checked={protect} onChange={(e) => (setProtect(e.target.checked), setPhase({ kind: "idle" }))} />
          <span>
            Liquidation shield by {BRAND}
            <small>
              {!protect
                ? "Pays your margin back if the price reaches your liquidation level"
                : !valid
                  ? "Enter a margin of at least 1 USDC"
                  : tooClose
                    ? "This liquidation price is too close to the mark to shield"
                    : !quote
                      ? "Quoting…"
                      : !quote.ok && quote.reason !== "cover_too_large"
                        ? (quote.error ?? quote.reason ?? "No quote")
                        : `Pays ${usdc(cover)} if ${asset} ${strikeWord} ${usd(quote.strike)} before ${quote.expiry ? localTime(quote.expiry) : "expiry"}`}
            </small>
          </span>
          <span className="ticket-price">{protect && premium != null ? `${quote?.exists === false ? "≈ " : ""}${usdc(premium)}` : ""}</span>
        </label>
        {protect && (
          <>
            <div className="split ticket-window">
              <span className="secondary">Cover lasts</span>
              <div className="seg">
                {WINDOWS.map((x) => (
                  <button key={x} className={win === x ? "on" : ""} aria-pressed={win === x} onClick={() => (setWin(x), x !== "demo" && leverage === DEMO_LEVERAGE && setLeverage(20), setPhase({ kind: "idle" }))}>
                    {WINDOW_LABEL[x]}
                  </button>
                ))}
              </div>
            </div>
            <label className="check">
              <input type="checkbox" checked={toMargin} onChange={(e) => setToMargin(e.target.checked)} />
              <span>
                Top up my margin at the touch
                <small>The payout lands in your margin account the moment the barrier is hit, with nothing to sign, so the position has collateral before it is liquidated</small>
              </span>
            </label>
          </>
        )}
      </div>

      <div className="kv ticket-total">
        <span className="k">Margin, simulated</span>
        <span className="v">{valid ? usdc(m) : "—"}</span>
        <span className="k">Shield premium, paid now</span>
        <span className="v big">{premium != null ? usdc(premium) : protect ? "—" : usdc(0)}</span>
      </div>

      {phase.kind === "done" ? (
        <div className="msg good" role="status">
          Order placed{phase.sig ? " with its shield" : ""}
          {phase.sig && (
            <>
              {" · "}
              <a href={explorerTx(phase.sig)} target="_blank" rel="noreferrer">
                View transaction
              </a>
            </>
          )}
          <button className="small ghost" onClick={() => setPhase({ kind: "idle" })}>
            New order
          </button>
        </div>
      ) : protect && !w.address ? (
        <button className="primary wide" onClick={w.openConnect}>
          Connect a wallet to continue
        </button>
      ) : protect && low ? (
        <>
          <div className="msg bad">Balance too low for the shield: you hold {usdc(w.usdc)}</div>
          <button className="wide" onClick={() => w.faucet().catch(() => undefined)}>
            Get mUSDC from the faucet
          </button>
        </>
      ) : (
        <button className="primary wide" onClick={place} disabled={!valid || entry == null || working || (protect && !canShield)} aria-busy={working}>
          {working ? phase.text : `${side === "long" ? "Long" : "Short"} ${asset}${canShield ? " with shield" : ""}`}
        </button>
      )}
      {phase.kind === "error" && (
        <div className="msg bad" role="alert">
          {phase.msg}
        </div>
      )}
    </section>
  );
}
