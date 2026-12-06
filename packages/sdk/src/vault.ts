// Underwriting vault series. One series per Day expiry: deposits are taken at par until they close,
// the keeper then spreads the capital over that day's pools, and the series settles after they resolve.
import { TOUCH_GRACE } from "./params.js";
import { dayExpiry } from "./select.js";

const DAY = 86400;
/** Deposits close this long before the series' Day expiry (the day's ladder is a few hours old by then). */
export const VAULT_CLOSE_LEAD = 20 * 3600;
/** After expiry: the proof window, then a margin for the resolver. */
export const VAULT_SETTLE_DELAY = TOUCH_GRACE + 300;
/** A series is only offered while its deposits stay open at least this long. */
export const VAULT_MIN_OPEN_SECS = 1800;
/** Smallest amount worth one pool's transaction, in raw USDC units. */
export const VAULT_MIN_DEPLOY = 1_000_000n;

export const seriesTimes = (expiryTs: number) => ({ id: expiryTs, closeTs: expiryTs - VAULT_CLOSE_LEAD, settleTs: expiryTs + VAULT_SETTLE_DELAY });

/** The Day expiry of the series a depositor can join now. */
export function openSeriesExpiry(now: number): number {
  let e = dayExpiry(now);
  while (e - DAY - VAULT_CLOSE_LEAD - now >= VAULT_MIN_OPEN_SECS) e -= DAY;
  while (e - VAULT_CLOSE_LEAD - now < VAULT_MIN_OPEN_SECS) e += DAY;
  return e;
}

export type SeriesPhase = "open" | "closed" | "active" | "settling" | "settled";

/** open: taking deposits. closed: deposits over, nothing at risk. active: capital in pools. settling: waiting for the last pools. */
export function seriesPhase(v: { closeTs: number; settleTs: number; totalDeployed: bigint; settled: boolean }, now: number): SeriesPhase {
  if (v.settled) return "settled";
  if (now < v.closeTs) return "open";
  if (v.totalDeployed === 0n) return "closed";
  return now < v.settleTs ? "active" : "settling";
}

/** Even split of idle capital over up to `pools` pools; the remainder goes to the first. */
export function splitDeploy(idle: bigint, pools: number, min: bigint = VAULT_MIN_DEPLOY): bigint[] {
  if (pools <= 0 || idle < min) return [];
  const affordable = idle / min;
  const n = BigInt(affordable < BigInt(pools) ? affordable : BigInt(pools));
  const each = idle / n;
  const out = Array.from({ length: Number(n) }, () => each);
  out[0] += idle - each * n;
  return out;
}

/** What `shares` redeem for once a series has settled. Mirrors Vault::redeem_value. */
export function redeemValue(shares: bigint, finalAssets: bigint, finalShares: bigint): bigint {
  return finalShares === 0n ? 0n : (shares * finalAssets) / finalShares;
}
