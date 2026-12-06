// Mirror of docs/SPEC.md Section 3 "Parameters". That table is the only source
// of these values; change it there first, then here.

export type Asset = "SOL" | "ETH" | "BTC";
/** Every asset Shield lists, SOL first (the default). */
export const ASSETS: readonly Asset[] = ["SOL", "BTC", "ETH"];

/** Strike grid step in USD. */
export const STRIKE_STEP: Record<Asset, number> = { SOL: 0.5, ETH: 10, BTC: 250 };
/** Strike sits this far inside the liquidation price. */
export const BASIS_BUFFER = 0.0025;
/** Minimum gap between K and spot at purchase. */
export const MIN_DISTANCE = 0.01;
/** Minimum life of a Day market at purchase (seconds). */
export const MIN_DAY_LEAD = 3 * 3600;
/** Minimum life of a Week market at purchase (seconds). */
export const MIN_WEEK_LEAD = 24 * 3600;
/** Window for late touch proofs after expiry (seconds). */
export const TOUCH_GRACE = 600;
/** Oldest Pyth price create_market accepts (seconds). */
export const CREATE_MAX_PRICE_AGE = 60;
/** Default min_output tolerance. */
export const SLIPPAGE = 0.01;
/** Treasury liquidity per new market (USDC). Spec says 100; S8 fallback (no grant) sets 50. */
export const SEED_USDC = 50;
/** Largest cover as a share of the pool's YES reserve. */
export const MAX_COVER_SHARE = 0.25;
/** Maintenance margin assumed when estimating a manual position's liquidation price. */
export const MANUAL_MAINT_MARGIN = 0.01;
/** Multiplier on realised volatility. */
export const VOL_MARKUP = 1.2;
/** Clamp on annualised volatility. */
export const VOL_FLOOR = 0.4;
export const VOL_CAP = 2.0;
/** pm-AMM initial_price_bps clamp. */
export const INIT_PRICE_BPS_MIN = 100;
export const INIT_PRICE_BPS_MAX = 9900;
/** Rebalancer trigger: absolute gap (probability points) or relative gap, whichever is larger. */
export const REBALANCE_BAND_ABS = 0.02;
export const REBALANCE_BAND_REL = 0.25;
/** Cap on rebalancer spending per market per hour (USDC). */
export const REBALANCE_BUDGET = 10;
/** Demo expiry length (seconds). */
export const DEMO_EXPIRY_SECS = 600;

/** Strikes pre-created per expiry, as signed fractions of spot. */
export const CORE_LADDER_DAY = { below: [-0.03, -0.05, -0.08, -0.1], above: [0.03, 0.05, 0.1] } as const;
export const CORE_LADDER_WEEK = { below: [-0.1, -0.15, -0.2], above: [] as number[] } as const;
/** BTC and ETH start with a shorter ladder; any other strike is created on demand from a quote. */
export const MINOR_LADDER_DAY = { below: [-0.03, -0.05], above: [0.03] } as const;
export const MINOR_LADDER_WEEK = { below: [-0.05, -0.1], above: [] } as const;

/** Pyth price feed ids (hex, no 0x). SOL confirmed in spike S3. */
export const PYTH_FEED_ID: Record<Asset, string> = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
};

/** External program ids and mints (devnet). */
export const PM_AMM_PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const COLLATERAL_MINT_DEVNET = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const USDC_DECIMALS = 6;
/** pm-AMM swap fee on the USDC leg. */
export const PM_AMM_FEE = 0.02;

/** Demo windows only (not in SPEC Section 3; logged in docs/SPIKES.md Decisions):
 *  a 10-minute market needs a strike a few bps from spot to be touched on camera. */
export const DEMO_STRIKE_STEP: Record<Asset, number> = { SOL: 0.01, ETH: 0.5, BTC: 10 };
export const DEMO_MIN_DISTANCE = 0.0005;
