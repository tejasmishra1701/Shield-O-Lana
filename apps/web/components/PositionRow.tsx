"use client";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { selectStrike } from "@shield/sdk";
import { ManualPosition } from "@/lib/positions";
import { pct, usdc } from "@/lib/format";
import { Rail } from "@/components/Rail";

export function PositionRow({ p, spot, size, onShield, onRemove }: { p: ManualPosition; spot: number | null; size?: number; onShield: () => void; onRemove?: () => void }) {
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
          <span className="muted mono">{Number(p.leverage.toFixed(1))}x</span>
        </div>
        <div className="facts">
          {size != null && (
            <>
              <span>Size</span>
              <span>{size} SOL</span>
            </>
          )}
          <span>{size != null ? "Collateral" : "Margin"}</span>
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
        {onRemove && (
          <button className="ghost small" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
