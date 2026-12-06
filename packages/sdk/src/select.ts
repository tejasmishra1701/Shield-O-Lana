// Strike, expiry and ladder selection (SPEC Section 3).
import { Asset, BASIS_BUFFER, DEMO_EXPIRY_SECS, DEMO_MIN_DISTANCE, DEMO_STRIKE_STEP, MIN_DAY_LEAD, MIN_DISTANCE, MIN_WEEK_LEAD, STRIKE_STEP } from "./params.js";

export type Side = "long" | "short";
export type Direction = "below" | "above";
export type Window = "day" | "week" | "demo";
export type StrikeChoice = { ok: true; strike: number; direction: Direction } | { ok: false; reason: "too_close" };

const DAY = 86_400;
const EPS = 1e-9;
const tidy = (x: number) => Number(x.toFixed(8));
const ceilStep = (x: number, step: number) => tidy(Math.ceil(x / step - EPS) * step);
const floorStep = (x: number, step: number) => tidy(Math.floor(x / step + EPS) * step);
const nearestStep = (x: number, step: number) => tidy(Math.round(x / step) * step);

/** K from the liquidation price L, rounded toward spot so a price liquidation always implies a touch. */
export function selectStrike(a: { asset: Asset; side: Side; liq: number; spot: number; window?: Window }): StrikeChoice {
  const demo = a.window === "demo";
  const step = demo ? DEMO_STRIKE_STEP[a.asset] : STRIKE_STEP[a.asset];
  const minDistance = demo ? DEMO_MIN_DISTANCE : MIN_DISTANCE;
  const long = a.side === "long";
  const strike = long ? ceilStep(a.liq * (1 + BASIS_BUFFER), step) : floorStep(a.liq * (1 - BASIS_BUFFER), step);
  const gap = long ? (a.spot - strike) / a.spot : (strike - a.spot) / a.spot;
  if (gap < minDistance - EPS) return { ok: false, reason: "too_close" };
  return { ok: true, strike, direction: long ? "below" : "above" };
}

/** Next 00:00 UTC at least MIN_DAY_LEAD away. */
export function dayExpiry(now: number): number {
  let t = (Math.floor(now / DAY) + 1) * DAY;
  while (t - now < MIN_DAY_LEAD) t += DAY;
  return t;
}

/** Next Friday 00:00 UTC at least MIN_WEEK_LEAD away. */
export function weekExpiry(now: number): number {
  let t = (Math.floor(now / DAY) + 1) * DAY;
  const isFriday = (x: number) => (Math.floor(x / DAY) + 4) % 7 === 5; // 1970-01-01 was a Thursday
  while (!isFriday(t) || t - now < MIN_WEEK_LEAD) t += DAY;
  return t;
}

export function demoExpiry(now: number): number {
  return now + DEMO_EXPIRY_SECS;
}

/** Core-ladder strikes for signed offsets from spot, on the strike grid. */
export function ladderStrikes(asset: Asset, spot: number, offsets: readonly number[]): { strike: number; direction: Direction }[] {
  return offsets.map((o) => ({ strike: nearestStep(spot * (1 + o), STRIKE_STEP[asset]), direction: o < 0 ? "below" : "above" }));
}

/** USD price -> Pyth exponent -8 integer. */
export function toE8(usd: number): bigint {
  return BigInt(Math.round(usd * 1e8));
}

export function fromE8(e8: bigint | number): number {
  return Number(e8) / 1e8;
}
