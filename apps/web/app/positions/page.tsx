"use client";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { ASSETS, Asset, Side, estimateLiquidation } from "@shield/sdk";
import { ManualPosition, loadPositions, savePositions } from "@/lib/positions";
import { api } from "@/lib/wallet";
import { PhoenixPanel } from "@/components/PhoenixPanel";
import { usd } from "@/lib/format";
import { ShieldSheet } from "@/components/ShieldSheet";
import { PositionRow } from "@/components/PositionRow";
import { assetFromQuery, positionFromQuery } from "@/lib/share";

const DEMO = process.env.NEXT_PUBLIC_ENABLE_DEMO === "true";

export default function Positions() {
  const [positions, setPositions] = useState<ManualPosition[]>([]);
  const [spots, setSpots] = useState<Partial<Record<Asset, number>> | null>(null);
  const spot = spots?.SOL ?? null;
  const [open, setOpen] = useState<ManualPosition | null>(null);

  const [shared, setShared] = useState(false);
  useEffect(() => setPositions(loadPositions()), []);
  // A share link (/positions?side=long&liq=58.2) opens the shield sheet for that position once the price is known,
  // and the landing page's call to action (/positions?demo=1) opens one for a demo position.
  useEffect(() => {
    if (spots == null || shared) return;
    const q = new URLSearchParams(window.location.search);
    const linkSpot = spots[assetFromQuery(q)];
    if (linkSpot == null) return;
    const p = positionFromQuery(q, linkSpot);
    setShared(true);
    if (q.get("demo") === "1") {
      window.history.replaceState(null, "", window.location.pathname);
      return tryDemo();
    }
    if (!p) return;
    setOpen(p);
    window.history.replaceState(null, "", window.location.pathname);
  }, [spots, shared]);
  useEffect(() => {
    const load = () =>
      api<{ spot: number; spots?: Partial<Record<Asset, number>> }>("/api/markets")
        .then((m) => setSpots({ SOL: m.spot, ...m.spots }))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  const update = (p: ManualPosition[]) => {
    setPositions(p);
    savePositions(p);
  };
  /** The landing page's call to action: a position close to liquidation, with its shield sheet open. */
  function tryDemo() {
    if (!spot) return;
    const p: ManualPosition = DEMO
      ? { id: crypto.randomUUID(), asset: "SOL", side: "long", entry: spot, leverage: 50, margin: 10, liq: Number((spot * (1 - 0.0035)).toFixed(2)), createdAt: Date.now() }
      : { id: crypto.randomUUID(), asset: "SOL", side: "long", entry: spot, leverage: 10, margin: 10, liq: Number(estimateLiquidation("long", spot, 10).toFixed(2)), createdAt: Date.now() };
    update([p, ...loadPositions()]);
    setOpen(p);
  }

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Positions</h1>
          <p className="sub">Enter a perp position from any venue, then shield it at its liquidation price. The shield pays if the price touches it before expiry</p>
        </div>
        <div className="figure">
          <div className="label">SOL · Pyth</div>
          <div className="value settle" key={spot ? usd(spot) : "none"}>
            {spot ? usd(spot) : "…"}
          </div>
        </div>
      </div>

      <div className="stack">
        <PhoenixPanel spots={spots} onShield={setOpen} />
        <ManualForm spots={spots} onAdd={(p) => update([p, ...positions])} />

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
                <PositionRow key={p.id} p={p} spot={spots?.[p.asset] ?? null} onShield={() => setOpen(p)} onRemove={() => update(positions.filter((x) => x.id !== p.id))} />
              ))}
            </div>
          )}
        </section>
      </div>
      {open && spots?.[open.asset] != null && <ShieldSheet position={open} spot={spots[open.asset]!} onClose={() => setOpen(null)} />}
    </main>
  );
}

function ManualForm({ spots, onAdd }: { spots: Partial<Record<Asset, number>> | null; onAdd: (p: ManualPosition) => void }) {
  const [asset, setAsset] = useState<Asset>("SOL");
  const spot = spots?.[asset] ?? null;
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
      asset,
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
    // A position about 0.35% from liquidation, so a 10-minute Demo shield sits ~0.1% from spot and is likely touched while you watch.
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
          <select name="asset" value={asset} onChange={(e) => (setAsset(e.target.value as Asset), setEntry(""), setLiqEdited(false))}>
            {ASSETS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label>
          Side
          <select name="side" value={side} onChange={(e) => (setSide(e.target.value as Side), setLiqEdited(false))}>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label>
          Entry price, USD
          <input name="entry" autoComplete="off" inputMode="decimal" value={entry} onChange={(e) => (setEntry(e.target.value), setLiqEdited(false))} />
        </label>
        <label>
          Leverage
          <input name="leverage" autoComplete="off" inputMode="decimal" value={leverage} onChange={(e) => (setLeverage(e.target.value), setLiqEdited(false))} />
        </label>
        <label>
          Margin, USDC
          <input name="margin" autoComplete="off" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
        </label>
        <label>
          Liquidation price, USD
          <input name="liquidation" autoComplete="off" inputMode="decimal" value={liq} onChange={(e) => (setLiq(e.target.value), setLiqEdited(true))} />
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
