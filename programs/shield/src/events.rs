use anchor_lang::prelude::*;

#[event]
pub struct MarketCreated {
    pub barrier_market: Pubkey,
    pub ts: i64,
    pub feed_id: [u8; 32],
    pub direction: u8,
    pub strike_e8: u64,
    pub expiry_ts: i64,
    pub pm_market: Pubkey,
    pub pm_market_id: u64,
    pub spot_e8: i64,
}

#[event]
pub struct Touched {
    pub barrier_market: Pubkey,
    pub ts: i64,
    pub price_e8: i64,
    pub publish_time: i64,
    pub touched_by: Pubkey,
}

#[event]
pub struct Resolved {
    pub barrier_market: Pubkey,
    pub ts: i64,
    pub yes: bool,
}

#[event]
pub struct ShieldRecorded {
    pub barrier_market: Pubkey,
    pub ts: i64,
    pub shield: Pubkey,
    pub owner: Pubkey,
    pub cover: u64,
    pub premium_paid: u64,
    pub venue: u8,
}

#[event]
pub struct ShieldClaimed {
    pub barrier_market: Pubkey,
    pub ts: i64,
    pub shield: Pubkey,
    pub owner: Pubkey,
    pub cover: u64,
}
