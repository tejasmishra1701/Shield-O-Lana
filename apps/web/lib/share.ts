import type { ManualPosition } from "@/lib/positions";

/** A link that opens Shield with this position's shield sheet ready: /?side=long&liq=58.2&entry=64&lev=10&margin=100 */
export function shareUrl(p: Pick<ManualPosition, "side" | "liq" | "entry" | "leverage" | "margin">, origin: string): string {
  const q = new URLSearchParams({ side: p.side, liq: String(Number(p.liq.toFixed(4))), entry: String(Number(p.entry.toFixed(4))), lev: String(Number(p.leverage.toFixed(2))), margin: String(Number(p.margin.toFixed(2))) });
  return `${origin}/?${q}`;
}

/** The position a share link describes. Only side and liq are required; the rest fall back to spot, 10x and 10 USDC. */
export function positionFromQuery(q: URLSearchParams, spot: number): ManualPosition | null {
  const side = q.get("side");
  const liq = Number(q.get("liq"));
  if ((side !== "long" && side !== "short") || !(liq > 0)) return null;
  const num = (k: string, fallback: number, ok: (x: number) => boolean) => {
    const x = Number(q.get(k));
    return q.get(k) != null && Number.isFinite(x) && ok(x) ? x : fallback;
  };
  return {
    id: `shared-${side}-${liq}`,
    asset: "SOL",
    side,
    liq,
    entry: num("entry", spot, (x) => x > 0),
    leverage: num("lev", 10, (x) => x > 1 && x <= 200),
    margin: num("margin", 10, (x) => x > 0 && x <= 1_000_000),
    createdAt: Date.now(),
  };
}
