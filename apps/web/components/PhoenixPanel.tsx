"use client";
import { useCallback, useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import type { Asset } from "@shield/sdk";
import { ManualPosition } from "@/lib/positions";
import { api, useWallet } from "@/lib/wallet";
import { short, usd } from "@/lib/format";
import { PositionRow } from "@/components/PositionRow";

type PhoenixPosition = {
  symbol: string;
  side: "long" | "short";
  sizeBase: number;
  entryPrice: number;
  markPrice: number | null;
  collateralUsd: number;
  liqPrice: number | null;
  liqSource: "hawkeye" | "api" | null;
  subaccount: number;
};

const KEY = "shield.watch.v1";

/** Live Phoenix positions, read-only from mainnet: the connected wallet's own, or any watched address. Signing stays on devnet. */
export function PhoenixPanel({ spots, onShield }: { spots: Partial<Record<Asset, number>> | null; onShield: (p: ManualPosition) => void }) {
  const [input, setInput] = useState("");
  const [wallet, setWallet] = useState<string | null>(null);
  const [rows, setRows] = useState<PhoenixPosition[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const me = useWallet();
  // A connected wallet's own positions show without typing anything; a watched address takes priority.
  const own = me.mode === "connected" ? me.address : null;
  const target = wallet ?? own;

  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    if (saved) setWallet(saved);
  }, []);

  const load = useCallback(async (w: string, quiet = false) => {
    if (!quiet) setBusy(true);
    try {
      const r = await api<{ wallet: string; positions: PhoenixPosition[] }>(`/api/positions?wallet=${w}`);
      setRows(r.positions);
      setErr(null);
      return true;
    } catch (e: any) {
      if (!quiet) setErr(e.message);
      return false;
    } finally {
      if (!quiet) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!target) return;
    setRows(null);
    void load(target);
    const t = setInterval(() => void load(target, true), 20_000);
    return () => clearInterval(t);
  }, [target, load]);

  async function watch() {
    const w = input.trim();
    if (!w) return;
    setRows(null);
    if (await load(w)) {
      localStorage.setItem(KEY, w);
      setWallet(w);
      setInput("");
    }
  }

  function stop() {
    localStorage.removeItem(KEY);
    setWallet(null);
    setRows(null);
    setErr(null);
  }

  return (
    <section className="card">
      <div className="card-h">
        <h2>
          Phoenix positions
          {target && (
            <span className="count" title={target}>
              {wallet ? short(wallet) : "your wallet"} · mainnet, read-only
            </span>
          )}
        </h2>
        {wallet && (
          <button className="ghost small" onClick={stop}>
            <X size={16} strokeWidth={1.5} />
            Stop watching
          </button>
        )}
      </div>

      {!wallet && (
        <div className="watch">
          <input
            aria-label="Wallet address"
            name="phoenix-wallet"
            autoComplete="off"
            placeholder="Wallet address with a Phoenix account…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void watch()}
            spellCheck={false}
          />
          <button onClick={watch} disabled={busy || !input.trim()} aria-busy={busy}>
            <Eye size={16} strokeWidth={1.5} />
            {busy ? "Reading…" : "Watch address"}
          </button>
        </div>
      )}
      {!wallet && !err && <p className="caption">Stave reads the position and its liquidation price from Phoenix. Nothing is signed on mainnet</p>}
      {err && <div className="msg bad">{err}</div>}

      {target && rows == null && !err && <p className="muted">Reading positions from Phoenix…</p>}
      {target && rows != null && rows.length === 0 && (
        <div className="empty">
          No open SOL, BTC or ETH position on Phoenix
          <div className="caption">Stave covers SOL, BTC and ETH perps</div>
        </div>
      )}
      {target && rows != null && rows.length > 0 && (
        <div className="positions">
          {rows.map((r) => {
            const asset = r.symbol as Asset;
            const spot = spots?.[asset] ?? null;
            const mark = r.markPrice ?? spot ?? r.entryPrice;
            if (r.liqPrice == null) {
              return (
                <div className="pos" key={`${r.subaccount}-${r.symbol}`}>
                  <div className="who">
                    <div className="title">
                      {r.symbol} {r.side}
                    </div>
                  </div>
                  <span className="secondary">
                    {r.sizeBase} {r.symbol} at {usd(r.entryPrice)}. Phoenix reports no liquidation price for this position
                  </span>
                </div>
              );
            }
            const p: ManualPosition = {
              id: `phoenix-${wallet}-${r.subaccount}-${r.symbol}`,
              asset,
              side: r.side,
              entry: r.entryPrice,
              leverage: r.collateralUsd > 0 ? (r.sizeBase * mark) / r.collateralUsd : 1,
              margin: r.collateralUsd,
              liq: r.liqPrice,
              createdAt: 0,
            };
            return <PositionRow key={`${r.subaccount}-${r.symbol}`} p={p} spot={spot} size={r.sizeBase} onShield={() => onShield(p)} />;
          })}
        </div>
      )}
    </section>
  );
}
