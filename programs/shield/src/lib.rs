//! Shield: barrier markets on the pm-AMM, resolved from Pyth prices.
//! The program records barrier markets, verifies touches, and is the pm-AMM
//! market authority (it signs initialize_market and resolve_market by CPI).
//! It holds no user funds; the only token movement is sweep_fees.
//! Interface: docs/SPEC.md Section 5.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

pub mod error;
pub mod events;
pub mod state;

use error::ShieldError;
use events::*;
use state::*;

declare_id!("8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ");

// CPI client for the pm-AMM, generated from idls/pm_amm.json.
declare_program!(pm_amm);
use pm_amm::program::PmAmm;

#[program]
pub mod shield {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, keeper: Pubkey, touch_grace_secs: i64) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.keeper = keeper;
        c.pm_amm_program = ctx.accounts.pm_amm_program.key();
        c.collateral_mint = ctx.accounts.collateral_mint.key();
        c.touch_grace_secs = touch_grace_secs;
        c.paused = false;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn create_market(
        ctx: Context<CreateMarket>,
        feed_id: [u8; 32],
        direction: u8,
        strike_e8: u64,
        expiry_ts: i64,
        initial_price_bps: u16,
        name: String,
    ) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(!cfg.paused, ShieldError::Paused);
        require!(direction == direction::BELOW || direction == direction::ABOVE, ShieldError::InvalidDirection);
        require!(strike_e8 > 0, ShieldError::InvalidStrike);
        let clock = Clock::get()?;
        let now = clock.unix_timestamp;
        require!(expiry_ts >= now.checked_add(MIN_MARKET_LIFE).ok_or(ShieldError::Overflow)?, ShieldError::ExpiryTooSoon);

        // A fresh, fully verified price for this feed proves the strike sits on the far side of spot,
        // so a new market is never already touchable.
        let price = ctx.accounts.price_update.get_price_no_older_than(&clock, CREATE_MAX_PRICE_AGE, &feed_id)?;
        require!(price.exponent == PRICE_EXPONENT, ShieldError::BadExponent);
        let spot = price.price as i128;
        let k = strike_e8 as i128;
        let far_side = if direction == direction::BELOW { k < spot } else { k > spot };
        require!(far_side, ShieldError::StrikeWrongSide);

        let barrier_key = ctx.accounts.barrier_market.key();
        let market_id = pm_market_id(&barrier_key);

        let b = &mut ctx.accounts.barrier_market;
        b.feed_id = feed_id;
        b.direction = direction;
        b.strike_e8 = strike_e8;
        b.open_ts = now;
        b.expiry_ts = expiry_ts;
        b.pm_market = ctx.accounts.pm_market.key();
        b.pm_market_id = market_id;
        b.status = status::OPEN;
        b.touch_price_e8 = 0;
        b.touch_publish_time = 0;
        b.touched_by = Pubkey::default();
        b.total_cover = 0;
        b.shield_count = 0;
        b.bump = ctx.bumps.barrier_market;

        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[ctx.bumps.authority]]];
        let a = &ctx.accounts;
        let cpi = CpiContext::new_with_signer(
            a.pm_amm_program.key(),
            pm_amm::cpi::accounts::InitializeMarket {
                authority: a.authority.to_account_info(),
                market: a.pm_market.to_account_info(),
                collateral_mint: a.collateral_mint.to_account_info(),
                yes_mint: a.yes_mint.to_account_info(),
                no_mint: a.no_mint.to_account_info(),
                vault: a.vault.to_account_info(),
                yes_metadata: a.yes_metadata.to_account_info(),
                no_metadata: a.no_metadata.to_account_info(),
                token_metadata_program: a.token_metadata_program.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
                rent: a.rent.to_account_info(),
            },
            seeds,
        );
        pm_amm::cpi::initialize_market(cpi, market_id, expiry_ts, name, initial_price_bps)?;

        emit!(MarketCreated {
            barrier_market: barrier_key,
            ts: now,
            feed_id,
            direction,
            strike_e8,
            expiry_ts,
            pm_market: ctx.accounts.pm_market.key(),
            pm_market_id: market_id,
            spot_e8: price.price,
        });
        Ok(())
    }

    /// Anyone may prove a touch with a fully verified Pyth update whose
    /// publish_time lies inside [open_ts, expiry_ts].
    pub fn touch(ctx: Context<Touch>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let grace = ctx.accounts.config.touch_grace_secs;
        let u = &ctx.accounts.price_update;
        let b = &mut ctx.accounts.barrier_market;

        require!(b.status == status::OPEN, ShieldError::MarketNotOpen);
        require!(now <= b.expiry_ts.checked_add(grace).ok_or(ShieldError::Overflow)?, ShieldError::GraceExpired);
        require!(u.verification_level == VerificationLevel::Full, ShieldError::NotFullyVerified);
        let m = &u.price_message;
        require!(m.feed_id == b.feed_id, ShieldError::WrongFeed);
        require!(m.exponent == PRICE_EXPONENT, ShieldError::BadExponent);
        require!(m.publish_time >= b.open_ts && m.publish_time <= b.expiry_ts, ShieldError::OutsideWindow);
        require!(b.crosses(m.price), ShieldError::StrikeNotReached);

        b.status = status::TOUCHED;
        b.touch_price_e8 = m.price;
        b.touch_publish_time = m.publish_time;
        b.touched_by = ctx.accounts.submitter.key();

        emit!(Touched {
            barrier_market: b.key(),
            ts: now,
            price_e8: m.price,
            publish_time: m.publish_time,
            touched_by: b.touched_by,
        });
        Ok(())
    }

    /// After expiry: a touched market resolves YES at once; an untouched one
    /// resolves NO once the grace period for late proofs has passed.
    pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let grace = ctx.accounts.config.touch_grace_secs;
        let b = &ctx.accounts.barrier_market;
        require!(b.status == status::OPEN || b.status == status::TOUCHED, ShieldError::AlreadyResolved);
        require!(now > b.expiry_ts, ShieldError::NotExpired);
        let yes = b.status == status::TOUCHED;
        if !yes {
            require!(now > b.expiry_ts.checked_add(grace).ok_or(ShieldError::Overflow)?, ShieldError::InGracePeriod);
        }

        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[ctx.bumps.authority]]];
        let cpi = CpiContext::new_with_signer(
            ctx.accounts.pm_amm_program.key(),
            pm_amm::cpi::accounts::ResolveMarket {
                signer: ctx.accounts.authority.to_account_info(),
                market: ctx.accounts.pm_market.to_account_info(),
            },
            seeds,
        );
        let side = if yes { pm_amm::types::Side::Yes } else { pm_amm::types::Side::No };
        pm_amm::cpi::resolve_market(cpi, side)?;

        let b = &mut ctx.accounts.barrier_market;
        b.status = if yes { status::RESOLVED_YES } else { status::RESOLVED_NO };
        emit!(Resolved { barrier_market: b.key(), ts: now, yes });
        Ok(())
    }

    /// Links a user's YES holding to a perp position. Sent in the same
    /// transaction as the pm-AMM swap that bought the YES shares.
    pub fn record_shield(
        ctx: Context<RecordShield>,
        shield_id: u64,
        cover: u64,
        premium_paid: u64,
        venue: u8,
        position_ref: [u8; 32],
    ) -> Result<()> {
        let _ = shield_id;
        require!(cover > 0, ShieldError::ZeroCover);
        require!(venue == venue::MANUAL || venue == venue::PHOENIX, ShieldError::InvalidVenue);
        let b = &mut ctx.accounts.barrier_market;
        require!(b.status == status::OPEN, ShieldError::MarketNotOpen);

        let pm_program = ctx.accounts.config.pm_amm_program;
        let (yes_mint, _) = Pubkey::find_program_address(&[b"yes_mint", b.pm_market.as_ref()], &pm_program);
        let yes = &ctx.accounts.owner_yes;
        require!(yes.mint == yes_mint && yes.owner == ctx.accounts.owner.key(), ShieldError::WrongYesAccount);
        require!(yes.amount >= cover, ShieldError::InsufficientYes);

        let now = Clock::get()?.unix_timestamp;
        let s = &mut ctx.accounts.shield;
        s.owner = ctx.accounts.owner.key();
        s.barrier_market = b.key();
        s.cover = cover;
        s.premium_paid = premium_paid;
        s.venue = venue;
        s.position_ref = position_ref;
        s.created_ts = now;
        s.claimed = false;
        s.bump = ctx.bumps.shield;

        b.total_cover = b.total_cover.checked_add(cover).ok_or(ShieldError::Overflow)?;
        b.shield_count = b.shield_count.checked_add(1).ok_or(ShieldError::Overflow)?;

        emit!(ShieldRecorded {
            barrier_market: b.key(),
            ts: now,
            shield: s.key(),
            owner: s.owner,
            cover,
            premium_paid,
            venue,
        });
        Ok(())
    }

    /// Bookkeeping only. Sent in the same transaction as the payout: pm-AMM redeem_pair from the
    /// moment of the touch (instant claim), or claim_winnings once the market has resolved YES.
    pub fn mark_claimed(ctx: Context<MarkClaimed>) -> Result<()> {
        let st = ctx.accounts.barrier_market.status;
        require!(st == status::TOUCHED || st == status::RESOLVED_YES, ShieldError::NotTouched);
        let s = &mut ctx.accounts.shield;
        require!(!s.claimed, ShieldError::AlreadyClaimed);
        s.claimed = true;
        emit!(ShieldClaimed {
            barrier_market: s.barrier_market,
            ts: Clock::get()?.unix_timestamp,
            shield: s.key(),
            owner: s.owner,
            cover: s.cover,
        });
        Ok(())
    }

    /// Moves creator fees (paid by the pm-AMM to the Authority's mUSDC account) to the treasury.
    pub fn sweep_fees(ctx: Context<SweepFees>, amount: u64) -> Result<()> {
        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[ctx.bumps.authority]]];
        let cpi = CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.authority_usdc.to_account_info(),
                to: ctx.accounts.treasury_usdc.to_account_info(),
                authority: ctx.accounts.authority.to_account_info(),
            },
            seeds,
        );
        token::transfer(cpi, amount)
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// CHECK: stored as the collateral mint; validated against pm-AMM calls later.
    pub collateral_mint: UncheckedAccount<'info>,
    pub pm_amm_program: Program<'info, PmAmm>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(feed_id: [u8; 32], direction: u8, strike_e8: u64, expiry_ts: i64)]
pub struct CreateMarket<'info> {
    #[account(mut, address = config.keeper @ ShieldError::NotKeeper)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA of this program; pm-AMM market authority. Pays pm-AMM rent, so it holds SOL.
    #[account(mut, seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = keeper,
        space = 8 + BarrierMarket::INIT_SPACE,
        seeds = [BARRIER_SEED, feed_id.as_ref(), &[direction], &strike_e8.to_le_bytes(), &expiry_ts.to_le_bytes()],
        bump
    )]
    pub barrier_market: Account<'info, BarrierMarket>,
    pub price_update: Account<'info, PriceUpdateV2>,
    /// CHECK: pm-AMM checks it is the PDA for the market id this program derives.
    #[account(mut)]
    pub pm_market: UncheckedAccount<'info>,
    /// CHECK: must be the configured collateral mint.
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM / Metaplex.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM / Metaplex.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,
    /// CHECK: Metaplex token metadata program, checked by the pm-AMM.
    pub token_metadata_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
    #[account(address = config.pm_amm_program)]
    pub pm_amm_program: Program<'info, PmAmm>,
}

#[derive(Accounts)]
pub struct Touch<'info> {
    pub submitter: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub barrier_market: Account<'info, BarrierMarket>,
    pub price_update: Account<'info, PriceUpdateV2>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    pub submitter: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA of this program; signs the CPI.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub barrier_market: Account<'info, BarrierMarket>,
    /// CHECK: must be the barrier market's pm-AMM market.
    #[account(mut, address = barrier_market.pm_market @ ShieldError::WrongPmMarket)]
    pub pm_market: UncheckedAccount<'info>,
    #[account(address = config.pm_amm_program)]
    pub pm_amm_program: Program<'info, PmAmm>,
}

#[derive(Accounts)]
#[instruction(shield_id: u64)]
pub struct RecordShield<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub barrier_market: Account<'info, BarrierMarket>,
    #[account(
        init,
        payer = owner,
        space = 8 + Shield::INIT_SPACE,
        seeds = [SHIELD_SEED, barrier_market.key().as_ref(), owner.key().as_ref(), &shield_id.to_le_bytes()],
        bump
    )]
    pub shield: Account<'info, Shield>,
    pub owner_yes: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MarkClaimed<'info> {
    pub owner: Signer<'info>,
    pub barrier_market: Account<'info, BarrierMarket>,
    #[account(mut, has_one = owner, has_one = barrier_market)]
    pub shield: Account<'info, Shield>,
}

#[derive(Accounts)]
pub struct SweepFees<'info> {
    #[account(address = config.admin @ ShieldError::NotAdmin)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA of this program; owns authority_usdc.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(mut, token::authority = authority, token::mint = config.collateral_mint)]
    pub authority_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.collateral_mint)]
    pub treasury_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
