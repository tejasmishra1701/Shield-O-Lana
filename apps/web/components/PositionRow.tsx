"use client";
import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, Check, Link2 } from "lucide-react";
import { selectStrike } from "@shield/sdk";
import { ManualPosition } from "@/lib/positions";
import { pct, usdc } from "@/lib/format";
import { Rail } from "@/components/Rail";
import { shareUrl } from "@/lib/share";

export function PositionRow({ p, spot, size, onShield, onRemove }: { p: ManualPosition; spot: number | null; size?: number; onShield: () => void; onRemove?: () => void }) {
  const long = p.side === "long";
  const dist = spot ? (long ? (spot - p.liq) / spot : (p.liq - spot) / spot) : null;
  const choice = spot ? selectStrike({ asset: p.asset, side: p.side, liq: p.liq, spot, window: "day" }) : null;
  const strike = choice?.ok ? choice.strike : null;
  const Icon = long ? ArrowUpRight : ArrowDownRight;
  const [copied, setCopied] = useState(false);
  async function share() {
    await navigator.clipboard.writeText(shareUrl(p, window.location.origin)).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="pos">
      <div className="who">
        <div className="title">
          <span className="side">
            <Icon size={16} strokeWidth={1.5} />
            {p.asset} {p.side}
          </span>
          <span className="muted mono">{Number(p.leverage.toFixed(1))}x</span>
        </div>
        <div className="facts">
          {size != null && (
            <>
              <span>Size</span>
              <span>
                {size} {p.asset}
              </span>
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
        <button className="icon ghost" onClick={share} title="Copy a link that opens this shield" aria-label="Copy a link that opens this shield">
          {copied ? <Check size={16} strokeWidth={1.5} /> : <Link2 size={16} strokeWidth={1.5} />}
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
