use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const AUTHORITY_SEED: &[u8] = b"authority";
pub const BARRIER_SEED: &[u8] = b"barrier";
pub const SHIELD_SEED: &[u8] = b"shield";

/// Pyth USD crypto feeds publish with exponent -8; strikes are stored as price × 10^8.
pub const PRICE_EXPONENT: i32 = -8;
/// Oldest Pyth price create_market accepts (SPEC Section 3, CREATE_MAX_PRICE_AGE).
pub const CREATE_MAX_PRICE_AGE: u64 = 60;
/// pm-AMM initialize_market requires end_ts >= now + 300.
pub const MIN_MARKET_LIFE: i64 = 300;

pub mod direction {
    pub const BELOW: u8 = 0;
    pub const ABOVE: u8 = 1;
}

pub mod status {
    pub const OPEN: u8 = 0;
    pub const TOUCHED: u8 = 1;
    pub const RESOLVED_YES: u8 = 2;
    pub const RESOLVED_NO: u8 = 3;
}

pub mod venue {
    pub const MANUAL: u8 = 0;
    pub const PHOENIX: u8 = 1;
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub pm_amm_program: Pubkey,
    pub collateral_mint: Pubkey,
    pub touch_grace_secs: i64,
    pub paused: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct BarrierMarket {
    pub feed_id: [u8; 32],
    pub direction: u8,
    pub strike_e8: u64,
    pub open_ts: i64,
    pub expiry_ts: i64,
    pub pm_market: Pubkey,
    pub pm_market_id: u64,
    pub status: u8,
    pub touch_price_e8: i64,
    pub touch_publish_time: i64,
    pub touched_by: Pubkey,
    pub total_cover: u64,
    pub shield_count: u32,
    pub bump: u8,
}

impl BarrierMarket {
    /// True when `price_e8` is at or beyond the strike in the market's direction.
    pub fn crosses(&self, price_e8: i64) -> bool {
        let p = price_e8 as i128;
        let k = self.strike_e8 as i128;
        match self.direction {
            direction::BELOW => p <= k,
            _ => p >= k,
        }
    }
}

#[account]
#[derive(InitSpace)]
pub struct Shield {
    pub owner: Pubkey,
    pub barrier_market: Pubkey,
    pub cover: u64,
    pub premium_paid: u64,
    pub venue: u8,
    pub position_ref: [u8; 32],
    pub created_ts: i64,
    pub claimed: bool,
    pub bump: u8,
}

/// pm_market_id = first 8 bytes (LE) of sha256("shield" || barrier_market).
pub fn pm_market_id(barrier_market: &Pubkey) -> u64 {
    let h = solana_sha256_hasher::hashv(&[b"shield", barrier_market.as_ref()]);
    u64::from_le_bytes(h.to_bytes()[..8].try_into().unwrap())
}
