// Manual-position liquidation estimate (SPEC Section 8). Deliberately early: the
// sheet tells users to prefer the liquidation price their venue shows.
import { MANUAL_MAINT_MARGIN } from "./params.js";
import type { Side } from "./select.js";

export function estimateLiquidation(side: Side, entry: number, leverage: number): number {
  if (!(leverage > 1) || !(entry > 0)) return NaN;
  return side === "long" ? entry * (1 - 1 / leverage + MANUAL_MAINT_MARGIN) : entry * (1 + 1 / leverage - MANUAL_MAINT_MARGIN);
}
