"use client";
import { useCallback, useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import { ManualPosition } from "@/lib/positions";
import { api } from "@/lib/wallet";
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

/** Live Phoenix positions of any wallet, read-only from mainnet. Signing still happens on devnet with the burner. */
export function PhoenixPanel({ spot, onShield }: { spot: number | null; onShield: (p: ManualPosition) => void }) {
  const [input, setInput] = useState("");
  const [wallet, setWallet] = useState<string | null>(null);
  const [rows, setRows] = useState<PhoenixPosition[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    if (!wallet) return;
    void load(wallet);
    const t = setInterval(() => void load(wallet, true), 20_000);
    return () => clearInterval(t);
  }, [wallet, load]);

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
          {wallet && (
            <span className="count" title={wallet}>
              {short(wallet)} · mainnet, read-only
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
            placeholder="Wallet address with a Phoenix account"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void watch()}
            spellCheck={false}
          />
          <button onClick={watch} disabled={busy || !input.trim()}>
            <Eye size={16} strokeWidth={1.5} />
            {busy ? "Reading…" : "Watch address"}
          </button>
        </div>
      )}
      {!wallet && !err && <p className="caption" style={{ margin: "12px 0 0" }}>Shield reads the position and its liquidation price from Phoenix. Nothing is signed on mainnet</p>}
      {err && <div className="msg bad">{err}</div>}

      {wallet && rows == null && !err && <p className="muted">Reading positions from Phoenix…</p>}
      {wallet && rows != null && rows.length === 0 && (
        <div className="empty">
          No open SOL position on Phoenix
          <div className="caption">Shield covers SOL perps for now</div>
        </div>
      )}
      {wallet && rows != null && rows.length > 0 && (
        <div className="positions">
          {rows.map((r) => {
            const mark = r.markPrice ?? spot ?? r.entryPrice;
            if (r.liqPrice == null) {
              return (
                <div className="pos" key={r.subaccount}>
                  <div className="who">
                    <div className="title">SOL {r.side}</div>
                  </div>
                  <span className="secondary">
                    {r.sizeBase} SOL at {usd(r.entryPrice)}. Phoenix reports no liquidation price for this position
                  </span>
                </div>
              );
            }
            const p: ManualPosition = {
              id: `phoenix-${wallet}-${r.subaccount}`,
              asset: "SOL",
              side: r.side,
              entry: r.entryPrice,
              leverage: r.collateralUsd > 0 ? (r.sizeBase * mark) / r.collateralUsd : 1,
              margin: r.collateralUsd,
              liq: r.liqPrice,
              createdAt: 0,
            };
            return <PositionRow key={r.subaccount} p={p} spot={spot} size={r.sizeBase} onShield={() => onShield(p)} />;
          })}
        </div>
      )}
    </section>
  );
}
