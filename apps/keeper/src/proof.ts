// Finding a late touch proof (SPEC Section 5, "Late proof"). Candles from a trading venue say where
// to look; only a signed Pyth price inside the market's window counts, so each candidate is checked on Hermes.
import type { Direction } from "@shield/sdk";

export type Bar = { time: number; low: number; high: number };
type Window = { from: number; to: number; period: number };

export const crosses = (direction: Direction, strike: number, price: number) => (direction === "below" ? price <= strike : price >= strike);

/** Start times of the bars that reach the strike (within `tolerance`), the deepest first. */
export function candidateBars(bars: Bar[], direction: Direction, strike: number, a: Window & { tolerance: number; max?: number }): number[] {
  const below = direction === "below";
  return bars
    .filter((b) => b.time + a.period > a.from && b.time <= a.to)
    .filter((b) => (below ? b.low <= strike * (1 + a.tolerance) : b.high >= strike * (1 - a.tolerance)))
    .sort((x, y) => (below ? x.low - y.low : y.high - x.high))
    .slice(0, a.max ?? 6)
    .map((b) => b.time);
}

/** Timestamps to ask Hermes for inside one bar, kept inside the market's window. */
export function probeTimes(bar: number, a: Window & { step: number }): number[] {
  const out: number[] = [];
  for (let t = bar; t < bar + a.period; t += a.step) if (t >= a.from && t <= a.to) out.push(t);
  return out;
}
