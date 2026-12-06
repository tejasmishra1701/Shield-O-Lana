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
    /// Bought inside an integrating venue's order ticket.
    pub const TICKET: u8 = 2;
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

// ---------------------------------------------------------------- underwriting vault

pub const VAULT_SEED: &[u8] = b"vault";
pub const VAULT_AUTH_SEED: &[u8] = b"vault_auth";
/// The series' one collateral account. Fixed by seeds so no other account can stand in for it.
pub const VAULT_USDC_SEED: &[u8] = b"vault_usdc";
pub const VAULT_POS_SEED: &[u8] = b"vpos";
pub const ALLOC_SEED: &[u8] = b"alloc";
pub const MARGIN_SEED: &[u8] = b"margin";
pub const MARGIN_USDC_SEED: &[u8] = b"margin_usdc";

/// One series of underwriting capital. Shares are issued at par while deposits are open, the keeper
/// spreads the capital across barrier-market pools once they close, and after every pool it used has
/// resolved the series settles and each share redeems for its part of what came back.
#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub vault_id: u64,
    pub deposits_close_ts: i64,
    pub settle_ts: i64,
    /// Shares outstanding. One share is one raw unit of collateral paid in.
    pub total_shares: u64,
    /// Collateral ever sent into pools. Par refunds stop once this is non-zero.
    pub total_deployed: u64,
    /// Pools that still hold this vault's liquidity.
    pub open_allocations: u32,
    pub settled: bool,
    /// Collateral in the vault and shares outstanding at settlement: the redemption rate.
    pub final_assets: u64,
    pub final_shares: u64,
    pub bump: u8,
    pub auth_bump: u8,
}

impl Vault {
    /// What `shares` redeem for after settlement, rounded down.
    pub fn redeem_value(&self, shares: u64) -> Option<u64> {
        if self.final_shares == 0 {
            return Some(0);
        }
        let v = (shares as u128).checked_mul(self.final_assets as u128)? / self.final_shares as u128;
        u64::try_from(v).ok()
    }
}

#[account]
#[derive(InitSpace)]
pub struct VaultPosition {
    pub owner: Pubkey,
    pub vault: Pubkey,
    pub shares: u64,
    pub bump: u8,
}

/// The vault's liquidity in one barrier market's pool.
#[account]
#[derive(InitSpace)]
pub struct Allocation {
    pub vault: Pubkey,
    pub barrier_market: Pubkey,
    pub deployed: u64,
    pub bump: u8,
}

/// A trader's margin account. A shield whose owner has delegated the YES shares to the program is
/// paid into it at the touch by anyone, so the cover arrives as margin without the trader signing.
#[account]
#[derive(InitSpace)]
pub struct MarginAccount {
    pub owner: Pubkey,
    /// Collateral ever paid in by auto-claims.
    pub restored_total: u64,
    pub bump: u8,
}

/// Set on Shield::venue by auto_claim: the cover was paid into the owner's margin account.
pub const PAID_AS_MARGIN: u8 = 0x80;
