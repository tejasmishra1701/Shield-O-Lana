"use client";
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { usd } from "@/lib/format";

// A week of price in miniature: it drifts, wicks down through the shield strike and the liquidation price, and comes back.
const PTS: [number, number][] = [
  [0, 96], [24, 88], [48, 100], [72, 84], [96, 92], [120, 78], [144, 90], [168, 82], [192, 98], [216, 92], [240, 110], [262, 104], [280, 128], [292, 150],
  [300, 196], [306, 236], [311, 262], [318, 240], [326, 190], [338, 150], [352, 132], [372, 118], [396, 126], [420, 108], [444, 116], [468, 100], [492, 106], [516, 92], [540, 98], [560, 90],
];
const LINE = "M" + PTS.map(([x, y]) => `${x} ${y}`).join(" L");
const AREA = `${LINE} L560 320 L0 320 Z`;
const STRIKE_Y = 215;
const LIQ_Y = 232;
const TOUCH_X = 303;

/** The hero picture: the wick that liquidates a long, the shield strike it crosses on the way, and the payout that lands at the touch. */
export function WickScene({ spot, liq, strike, cover }: { spot: number | null; liq: number | null; strike: number | null; cover: number }) {
  const [run, setRun] = useState(0);
  return (
    <figure className="scene" aria-label="A price wick crosses the shield strike just above the liquidation price, and the shield pays at the touch">
      <div className="scene-h">
        <span className="scene-pair">
          <b>SOL-PERP</b> 10x long
        </span>
        <span className="scene-spot mono">{spot ? usd(spot) : "…"}</span>
      </div>
      <svg key={run} viewBox="0 0 560 320" role="presentation" aria-hidden>
        <defs>
          <linearGradient id="scene-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="scene-stop-a" />
            <stop offset="1" className="scene-stop-b" />
          </linearGradient>
          <linearGradient id="scene-line" x1="0" y1="0" x2="560" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0" className="scene-line-a" />
            <stop offset="1" className="scene-line-b" />
          </linearGradient>
        </defs>
        {[60, 120, 180, 240, 300].map((y) => (
          <line key={y} className="scene-grid" x1="0" x2="560" y1={y} y2={y} />
        ))}
        <rect className="scene-danger" x="0" y={LIQ_Y} width="560" height={320 - LIQ_Y} />
        <line className="scene-liq" x1="0" x2="560" y1={LIQ_Y} y2={LIQ_Y} />
        <line className="scene-strike" x1="0" x2="560" y1={STRIKE_Y} y2={STRIKE_Y} />
        <path className="scene-area" d={AREA} />
        <path className="scene-price" d={LINE} pathLength={1} />
        <g className="scene-touch" transform={`translate(${TOUCH_X} ${STRIKE_Y})`}>
          <circle className="scene-ping" r="14" />
          <circle className="scene-dot" r="4.5" />
        </g>
        <text className="scene-lab strike" x="12" y={STRIKE_Y - 8}>
          Shield strike {strike ? usd(strike) : ""}
        </text>
        <text className="scene-lab liq" x="12" y={LIQ_Y + 18}>
          Liquidation {liq ? usd(liq) : ""}
        </text>
      </svg>
      <div className="scene-pay" key={`p${run}`}>
        <span className="scene-pay-k">Touch proven by Pyth</span>
        <span className="scene-pay-v mono">+{cover.toFixed(2)} USDC</span>
      </div>
      <button className="icon ghost scene-replay" onClick={() => setRun((r) => r + 1)} aria-label="Replay the animation" title="Replay the animation">
        <RotateCcw size={16} strokeWidth={1.5} aria-hidden />
      </button>
    </figure>
  );
}
