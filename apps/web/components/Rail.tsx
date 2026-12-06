import { usd } from "@/lib/format";

type Props = {
  spot: number | null;
  liq: number;
  entry?: number;
  strike?: number | null;
  side: "long" | "short";
};

/** One price scale: spot, entry, liquidation and the shield's barrier, with the cushion and the danger zone. */
export function Rail({ spot, liq, entry, strike, side }: Props) {
  const pts = [liq, ...(spot != null ? [spot] : []), ...(entry != null ? [entry] : []), ...(strike != null ? [strike] : [])];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(max - min, max * 0.002);
  const lo = min - span * 0.2;
  const hi = max + span * 0.2;
  const at = (x: number) => ((x - lo) / (hi - lo)) * 100;
  const align = (p: number) => (p < 12 ? "l" : p > 88 ? "r" : "");

  const liqP = at(liq);
  const spotP = spot != null ? at(spot) : null;
  const long = side === "long";
  // Danger zone runs from liquidation outward; the cushion is between liquidation and spot.
  const danger = long ? { left: 0, width: liqP } : { left: liqP, width: 100 - liqP };
  const cushion = spotP != null ? { left: Math.min(liqP, spotP), width: Math.abs(spotP - liqP) } : null;

  return (
    <div className="rail" aria-label={`Spot ${usd(spot)}, liquidation ${usd(liq)}${strike ? `, shield strike ${usd(strike)}` : ""}`}>
      <div className="track" />
      <div className="zone danger" style={{ left: `${danger.left}%`, width: `${danger.width}%` }} />
      {cushion && <div className="zone cushion" style={{ left: `${cushion.left}%`, width: `${cushion.width}%` }} />}
      {entry != null && Math.abs(at(entry) - (spotP ?? -99)) > 6 && (
        <Marker cls="entry" p={at(entry)} align={align(at(entry))} label="Entry" value={entry} />
      )}
      <Marker cls="liq" p={liqP} align={align(liqP)} label="Liquidation" value={liq} />
      {strike != null && <Marker cls="strike" p={at(strike)} align={align(at(strike))} label="Shield" value={strike} />}
      {spotP != null && (
        <div className="mk spot" style={{ left: `${spotP}%` }}>
          {(strike == null || Math.abs(at(strike) - spotP) > 14) && <span className={`lab ${align(spotP)}`}>{usd(spot)}</span>}
          <span className="dot" />
        </div>
      )}
    </div>
  );
}

function Marker({ cls, p, align, label, value }: { cls: string; p: number; align: string; label: string; value: number }) {
  return (
    <div className={`mk ${cls}`} style={{ left: `${p}%` }}>
      <span className="line" />
      <span className={`lab ${align}`}>
        <small>{label}</small>
        {usd(value)}
      </span>
    </div>
  );
}
