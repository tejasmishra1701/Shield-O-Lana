"use client";
import { useEffect, useState } from "react";
import { Side, estimateLiquidation } from "@shield/sdk";
import { ManualPosition, loadPositions, savePositions } from "@/lib/positions";
import { api } from "@/lib/wallet";
import { pct, usd, usdc } from "@/lib/format";
import { ShieldSheet } from "@/components/ShieldSheet";

const DEMO = process.env.NEXT_PUBLIC_ENABLE_DEMO === "true";

export default function Positions() {
  const [positions, setPositions] = useState<ManualPosition[]>([]);
  const [spot, setSpot] = useState<number | null>(null);
  const [open, setOpen] = useState<ManualPosition | null>(null);

  useEffect(() => setPositions(loadPositions()), []);
  useEffect(() => {
    const load = () =>
      api<{ spot: number }>("/api/markets")
        .then((m) => setSpot(m.spot))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  const update = (p: ManualPosition[]) => {
    setPositions(p);
    savePositions(p);
  };

  return (
    <main>
      <h1>Positions</h1>
      <p className="sub">
        SOL {spot ? usd(spot) : "…"}. Enter a position from any venue, then shield it at its liquidation price.
      </p>
      <ManualForm spot={spot} onAdd={(p) => update([p, ...positions])} />
      <div className="card">
        <h2>Your positions</h2>
        {positions.length === 0 ? (
          <p className="muted">No positions yet. Add one above.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Side</th>
                <th>Entry</th>
                <th>Leverage</th>
                <th>Margin</th>
                <th>Liquidation</th>
                <th>Distance</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => {
                const dist = spot ? (p.side === "long" ? (spot - p.liq) / spot : (p.liq - spot) / spot) : null;
                return (
                  <tr key={p.id}>
                    <td>
                      <span className={`pill ${p.side === "long" ? "good" : "warn"}`}>
                        SOL {p.side}
                      </span>
                    </td>
                    <td className="num">{usd(p.entry)}</td>
                    <td className="num">{p.leverage}x</td>
                    <td className="num">{usdc(p.margin)}</td>
                    <td className="num">{usd(p.liq)}</td>
                    <td className={`num ${dist != null && dist < 0 ? "bad" : ""}`}>{pct(dist, 2)}</td>
                    <td className="row" style={{ justifyContent: "flex-end" }}>
                      <button className="primary small" onClick={() => setOpen(p)}>
                        Shield
                      </button>
                      <button className="small" onClick={() => update(positions.filter((x) => x.id !== p.id))}>
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {open && spot != null && <ShieldSheet position={open} onClose={() => setOpen(null)} />}
    </main>
  );
}

function ManualForm({ spot, onAdd }: { spot: number | null; onAdd: (p: ManualPosition) => void }) {
  const [side, setSide] = useState<Side>("long");
  const [entry, setEntry] = useState("");
  const [leverage, setLeverage] = useState("10");
  const [margin, setMargin] = useState("10");
  const [liq, setLiq] = useState("");
  const [liqEdited, setLiqEdited] = useState(false);

  useEffect(() => {
    if (spot && !entry) setEntry(spot.toFixed(2));
  }, [spot, entry]);

  const est = estimateLiquidation(side, Number(entry), Number(leverage));
  useEffect(() => {
    if (!liqEdited && Number.isFinite(est)) setLiq(est.toFixed(2));
  }, [est, liqEdited]);

  const valid = Number(entry) > 0 && Number(leverage) > 1 && Number(margin) > 0 && Number(liq) > 0;

  function add() {
    onAdd({
      id: crypto.randomUUID(),
      asset: "SOL",
      side,
      entry: Number(entry),
      leverage: Number(leverage),
      margin: Number(margin),
      liq: Number(liq),
      createdAt: Date.now(),
    });
    setLiqEdited(false);
  }

  function demoPosition() {
    // A position about 0.35% from liquidation, so a 10-minute Demo shield sits ~0.1% from spot.
    if (!spot) return;
    setSide("long");
    setEntry(spot.toFixed(2));
    setLeverage("50");
    setMargin("10");
    setLiq((spot * (1 - 0.0035)).toFixed(2));
    setLiqEdited(true);
  }

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2>Manual position</h2>
        {DEMO && (
          <button className="small" onClick={demoPosition} disabled={!spot}>
            Fill a demo position
          </button>
        )}
      </div>
      <div className="grid">
        <label>
          Asset
          <select disabled value="SOL">
            <option>SOL</option>
          </select>
        </label>
        <label>
          Side
          <select value={side} onChange={(e) => (setSide(e.target.value as Side), setLiqEdited(false))}>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label>
          Entry price (USD)
          <input inputMode="decimal" value={entry} onChange={(e) => (setEntry(e.target.value), setLiqEdited(false))} />
        </label>
        <label>
          Leverage
          <input inputMode="decimal" value={leverage} onChange={(e) => (setLeverage(e.target.value), setLiqEdited(false))} />
        </label>
        <label>
          Margin (USDC)
          <input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
        </label>
        <label>
          Liquidation price (USD)
          <input inputMode="decimal" value={liq} onChange={(e) => (setLiq(e.target.value), setLiqEdited(true))} />
        </label>
      </div>
      <div className="row" style={{ justifyContent: "space-between", marginTop: 12 }}>
        <span className="caption">Use the liquidation price your venue shows. The prefilled value is an early estimate.</span>
        <button className="primary" onClick={add} disabled={!valid}>
          Add position
        </button>
      </div>
    </div>
  );
}
