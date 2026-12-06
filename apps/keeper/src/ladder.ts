// Which core-ladder rungs still need a market for one expiry. A direction that already
// holds as many markets as its ladder has rungs is complete, whatever spot has done since:
// re-targeting on every run would add a new rung each time spot drifts (2026-12-06 bug).
import type { Direction } from "@shield/sdk";

type Rung = { strike: number; direction: Direction };

export function missingLadderPoints(existing: Rung[], targets: Rung[]): Rung[] {
  const out: Rung[] = [];
  for (const dir of ["below", "above"] as const) {
    const want = targets.filter((t) => t.direction === dir);
    const have = existing.filter((m) => m.direction === dir);
    let room = want.length - have.length;
    if (room <= 0) continue;
    const unused = [...have];
    for (const t of want) {
      const i = unused.findIndex((m) => Math.abs(m.strike - t.strike) / t.strike < 0.01);
      if (i >= 0) unused.splice(i, 1);
      else if (room-- > 0) out.push(t);
    }
  }
  return out;
}
