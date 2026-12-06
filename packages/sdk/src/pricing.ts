// Fair price model (SPEC Section 3, "Fair price"). Single source of truth for the formula.
import { INIT_PRICE_BPS_MAX, INIT_PRICE_BPS_MIN, VOL_CAP, VOL_FLOOR, VOL_MARKUP } from "./params.js";

export const YEAR = 31_536_000;

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 erf, |error| < 1.5e-7). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Probability that driftless GBM touches `strike` before expiry. */
export function touchProbability(spot: number, strike: number, sigmaAnnual: number, secondsToExpiry: number): number {
  if (secondsToExpiry <= 0) return 0;
  if (strike === spot) return 1;
  const below = strike < spot;
  const tau = secondsToExpiry / YEAR;
  const s = sigmaAnnual * Math.sqrt(tau);
  const half = 0.5 * sigmaAnnual * sigmaAnnual * tau;
  const b = Math.log(strike / spot);
  const z = below ? b : -b; // always negative
  const p = below
    ? normCdf((z + half) / s) + (spot / strike) * normCdf((z - half) / s)
    : normCdf((z - half) / s) + (spot / strike) * normCdf((z + half) / s);
  return Math.min(1, Math.max(0, p));
}

/** Annualised realised vol of log returns between closes `periodSecs` apart, × VOL_MARKUP, clamped. */
export function sigmaFromCloses(closes: number[], periodSecs: number): number {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i] > 0 && closes[i - 1] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
  let sigma = 0;
  if (r.length >= 2) {
    const mean = r.reduce((a, b) => a + b, 0) / r.length;
    const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
    sigma = Math.sqrt(variance) * Math.sqrt(YEAR / periodSecs) * VOL_MARKUP;
  }
  return Math.min(VOL_CAP, Math.max(VOL_FLOOR, sigma));
}

/** pm-AMM initial_price_bps from a fair probability. */
export function initPriceBps(p: number): number {
  return Math.min(INIT_PRICE_BPS_MAX, Math.max(INIT_PRICE_BPS_MIN, Math.round(p * 10_000)));
}
