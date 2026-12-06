"use client";
import { useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Plus } from "lucide-react";
import { Side, estimateLiquidation, selectStrike } from "@shield/sdk";
import { ManualPosition, loadPositions, savePositions } from "@/lib/positions";
import { api } from "@/lib/wallet";
import { pct, usd, usdc } from "@/lib/format";
import { ShieldSheet } from "@/components/ShieldSheet";
import { Rail } from "@/components/Rail";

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
      <div className="head">
        <div>
          <h1>Positions</h1>
          <p className="sub">Enter a perp position from any venue, then shield it at its liquidation price. The shield pays if SOL touches that price before expiry</p>
        </div>
        <div className="figure">
          <div className="label">SOL · Pyth</div>
          <div className="value">{spot ? usd(spot) : "…"}</div>
        </div>
      </div>

      <div className="stack">
        <ManualForm spot={spot} onAdd={(p) => update([p, ...positions])} />

        <section className="card">
          <div className="card-h">
            <h2>
              Your positions<span className="count">{positions.length}</span>
            </h2>
          </div>
          {positions.length === 0 ? (
            <div className="empty">
              No positions yet
              <div className="caption">Add one above, or fill a demo position</div>
            </div>
          ) : (
            <div className="positions">
              {positions.map((p) => (
                <PositionRow key={p.id} p={p} spot={spot} onShield={() => setOpen(p)} onRemove={() => update(positions.filter((x) => x.id !== p.id))} />
              ))}
            </div>
          )}
        </section>
      </div>
      {open && spot != null && <ShieldSheet position={open} spot={spot} onClose={() => setOpen(null)} />}
    </main>
  );
}

function PositionRow({ p, spot, onShield, onRemove }: { p: ManualPosition; spot: number | null; onShield: () => void; onRemove: () => void }) {
  const long = p.side === "long";
  const dist = spot ? (long ? (spot - p.liq) / spot : (p.liq - spot) / spot) : null;
  const choice = spot ? selectStrike({ asset: "SOL", side: p.side, liq: p.liq, spot, window: "day" }) : null;
  const strike = choice?.ok ? choice.strike : null;
  const Icon = long ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="pos">
      <div className="who">
        <div className="title">
          <span className="side">
            <Icon size={16} strokeWidth={1.5} />
            SOL {p.side}
          </span>
          <span className="muted mono">{p.leverage}x</span>
        </div>
        <div className="facts">
          <span>Margin</span>
          <span>{usdc(p.margin)}</span>
          <span>To liquidation</span>
          <span className={dist != null && dist < 0.01 ? "bad" : ""}>{pct(dist, 2)}</span>
        </div>
      </div>
      <Rail spot={spot} liq={p.liq} entry={p.entry} strike={strike} side={p.side} />
      <div className="act">
        <button className="primary small" onClick={onShield}>
          Shield
        </button>
        <button className="ghost small" onClick={onRemove}>
          Remove
        </button>
      </div>
    </div>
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
    <section className="card">
      <div className="card-h">
        <h2>Add a position</h2>
        {DEMO && (
          <button className="small" onClick={demoPosition} disabled={!spot}>
            Fill a demo position
          </button>
        )}
      </div>
      <div className="fields">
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
          Entry price, USD
          <input inputMode="decimal" value={entry} onChange={(e) => (setEntry(e.target.value), setLiqEdited(false))} />
        </label>
        <label>
          Leverage
          <input inputMode="decimal" value={leverage} onChange={(e) => (setLeverage(e.target.value), setLiqEdited(false))} />
        </label>
        <label>
          Margin, USDC
          <input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
        </label>
        <label>
          Liquidation price, USD
          <input inputMode="decimal" value={liq} onChange={(e) => (setLiq(e.target.value), setLiqEdited(true))} />
        </label>
      </div>
      <div className="form-foot">
        <span className="caption">Use the liquidation price your venue shows. The prefilled value is an early estimate</span>
        <button className="primary" onClick={add} disabled={!valid}>
          <Plus size={16} strokeWidth={1.5} />
          Add position
        </button>
      </div>
    </section>
  );
}
