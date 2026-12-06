//! Shield: barrier markets on the pm-AMM, resolved from Pyth prices.
//! The program records barrier markets, verifies touches, and is the pm-AMM
//! market authority (it signs initialize_market and resolve_market by CPI).
//! Markets and shields hold no user funds. Two opt-in features do: the underwriting vault, whose capital
//! only moves into this program's own pools and back to its depositors, and margin accounts, which
//! receive a delegated shield's payout at the touch.
//! Interface: docs/SPEC.md Section 5.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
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
        require!(venue <= venue::TICKET, ShieldError::InvalidVenue);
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

    // ------------------------------------------------------------ underwriting vault

    /// Opens a series. `rent_lamports` funds the vault's signer, which pays pm-AMM rent for its LP positions.
    pub fn vault_create(ctx: Context<VaultCreate>, vault_id: u64, deposits_close_ts: i64, settle_ts: i64, rent_lamports: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(deposits_close_ts > now && settle_ts > deposits_close_ts, ShieldError::BadVaultTimes);
        let v = &mut ctx.accounts.vault;
        v.vault_id = vault_id;
        v.deposits_close_ts = deposits_close_ts;
        v.settle_ts = settle_ts;
        v.total_shares = 0;
        v.total_deployed = 0;
        v.open_allocations = 0;
        v.settled = false;
        v.final_assets = 0;
        v.final_shares = 0;
        v.bump = ctx.bumps.vault;
        v.auth_bump = ctx.bumps.vault_authority;
        if rent_lamports > 0 {
            anchor_lang::system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    anchor_lang::system_program::Transfer { from: ctx.accounts.keeper.to_account_info(), to: ctx.accounts.vault_authority.to_account_info() },
                ),
                rent_lamports,
            )?;
        }
        Ok(())
    }

    /// Shares are issued at par, and only while no capital is at risk.
    pub fn vault_deposit(ctx: Context<VaultDeposit>, amount: u64) -> Result<()> {
        require!(!ctx.accounts.config.paused, ShieldError::Paused);
        require!(amount > 0, ShieldError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        require!(!ctx.accounts.vault.settled && now < ctx.accounts.vault.deposits_close_ts, ShieldError::DepositsClosed);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer { from: ctx.accounts.owner_usdc.to_account_info(), to: ctx.accounts.vault_usdc.to_account_info(), authority: ctx.accounts.owner.to_account_info() },
            ),
            amount,
        )?;
        let vault_key = ctx.accounts.vault.key();
        let p = &mut ctx.accounts.position;
        p.owner = ctx.accounts.owner.key();
        p.vault = vault_key;
        p.shares = p.shares.checked_add(amount).ok_or(ShieldError::Overflow)?;
        p.bump = ctx.bumps.position;
        let v = &mut ctx.accounts.vault;
        v.total_shares = v.total_shares.checked_add(amount).ok_or(ShieldError::Overflow)?;
        emit!(VaultDeposited { vault: vault_key, ts: now, owner: p.owner, amount });
        Ok(())
    }

    /// The keeper picks the pools; the program only lets capital go into this program's own open
    /// barrier markets that resolve before the series settles.
    pub fn vault_deploy(ctx: Context<VaultDeploy>, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts;
        require!(now >= a.vault.deposits_close_ts, ShieldError::DepositsOpen);
        require!(!a.vault.settled, ShieldError::VaultSettled);
        require!(a.barrier_market.status == status::OPEN, ShieldError::MarketNotOpen);
        require!(a.barrier_market.expiry_ts <= a.vault.settle_ts, ShieldError::MarketOutlivesVault);
        require!(amount > 0, ShieldError::ZeroAmount);
        require!(amount <= a.vault_usdc.amount, ShieldError::InsufficientIdle);

        let vault_key = a.vault.key();
        let seeds: &[&[&[u8]]] = &[&[VAULT_AUTH_SEED, vault_key.as_ref(), &[a.vault.auth_bump]]];
        pm_amm::cpi::deposit_liquidity(
            CpiContext::new_with_signer(
                a.pm_amm_program.key(),
                pm_amm::cpi::accounts::DepositLiquidity {
                    signer: a.vault_authority.to_account_info(),
                    market: a.pm_market.to_account_info(),
                    collateral_mint: a.collateral_mint.to_account_info(),
                    vault: a.pm_vault.to_account_info(),
                    user_collateral: a.vault_usdc.to_account_info(),
                    lp_position: a.lp_position.to_account_info(),
                    system_program: a.system_program.to_account_info(),
                    token_program: a.token_program.to_account_info(),
                },
                seeds,
            ),
            amount,
        )?;

        let barrier_key = ctx.accounts.barrier_market.key();
        let al = &mut ctx.accounts.allocation;
        let fresh = al.vault == Pubkey::default();
        al.vault = vault_key;
        al.barrier_market = barrier_key;
        al.deployed = al.deployed.checked_add(amount).ok_or(ShieldError::Overflow)?;
        al.bump = ctx.bumps.allocation;
        let v = &mut ctx.accounts.vault;
        if fresh {
            v.open_allocations = v.open_allocations.checked_add(1).ok_or(ShieldError::Overflow)?;
        }
        v.total_deployed = v.total_deployed.checked_add(amount).ok_or(ShieldError::Overflow)?;
        emit!(VaultDeployed { vault: vault_key, ts: now, barrier_market: barrier_key, amount });
        Ok(())
    }

    /// Anyone may bring a resolved pool's capital home: the LP's tokens, then the winning side for collateral.
    pub fn vault_unwind(ctx: Context<VaultUnwind>) -> Result<()> {
        let st = ctx.accounts.barrier_market.status;
        require!(st == status::RESOLVED_YES || st == status::RESOLVED_NO, ShieldError::NotResolved);
        let vault_key = ctx.accounts.vault.key();
        let seeds: &[&[&[u8]]] = &[&[VAULT_AUTH_SEED, vault_key.as_ref(), &[ctx.accounts.vault.auth_bump]]];
        {
            let a = &ctx.accounts;
            if a.lp_position.owner == &a.pm_amm_program.key() && !a.lp_position.data_is_empty() {
                pm_amm::cpi::claim_lp_residuals(CpiContext::new_with_signer(
                    a.pm_amm_program.key(),
                    pm_amm::cpi::accounts::ClaimLpResiduals {
                        signer: a.vault_authority.to_account_info(),
                        market: a.pm_market.to_account_info(),
                        yes_mint: a.yes_mint.to_account_info(),
                        no_mint: a.no_mint.to_account_info(),
                        lp_position: a.lp_position.to_account_info(),
                        user_yes: a.vault_yes.to_account_info(),
                        user_no: a.vault_no.to_account_info(),
                        token_program: a.token_program.to_account_info(),
                    },
                    seeds,
                ))?;
            }
        }
        ctx.accounts.vault_yes.reload()?;
        ctx.accounts.vault_no.reload()?;
        let a = &ctx.accounts;
        let winning = if st == status::RESOLVED_YES { a.vault_yes.amount } else { a.vault_no.amount };
        if winning > 0 {
            pm_amm::cpi::claim_winnings(
                CpiContext::new_with_signer(
                    a.pm_amm_program.key(),
                    pm_amm::cpi::accounts::ClaimWinnings {
                        signer: a.vault_authority.to_account_info(),
                        market: a.pm_market.to_account_info(),
                        collateral_mint: a.collateral_mint.to_account_info(),
                        yes_mint: a.yes_mint.to_account_info(),
                        no_mint: a.no_mint.to_account_info(),
                        vault: a.pm_vault.to_account_info(),
                        user_yes: a.vault_yes.to_account_info(),
                        user_no: a.vault_no.to_account_info(),
                        user_collateral: a.vault_usdc.to_account_info(),
                        token_program: a.token_program.to_account_info(),
                    },
                    seeds,
                ),
                winning,
            )?;
        }
        let v = &mut ctx.accounts.vault;
        v.open_allocations = v.open_allocations.checked_sub(1).ok_or(ShieldError::Overflow)?;
        Ok(())
    }

    /// Fixes the redemption rate once every pool the series used is back and its settle time has come.
    pub fn vault_settle(ctx: Context<VaultSettle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let assets = ctx.accounts.vault_usdc.amount;
        let v = &mut ctx.accounts.vault;
        require!(!v.settled, ShieldError::VaultSettled);
        require!(v.total_deployed > 0 && v.open_allocations == 0 && now >= v.settle_ts, ShieldError::VaultNotReady);
        v.settled = true;
        v.final_assets = assets;
        v.final_shares = v.total_shares;
        emit!(VaultSettledEvent { vault: v.key(), ts: now, final_assets: assets, final_shares: v.total_shares });
        Ok(())
    }

    /// Before any capital is deployed a depositor leaves at par; after settlement at the series' rate.
    pub fn vault_withdraw(ctx: Context<VaultWithdraw>) -> Result<()> {
        let shares = ctx.accounts.position.shares;
        require!(shares > 0, ShieldError::NoShares);
        let v = &ctx.accounts.vault;
        let amount = if v.settled {
            v.redeem_value(shares).ok_or(ShieldError::Overflow)?
        } else {
            require!(v.total_deployed == 0, ShieldError::VaultInPlay);
            shares
        };
        let amount = amount.min(ctx.accounts.vault_usdc.amount);
        let vault_key = v.key();
        let seeds: &[&[&[u8]]] = &[&[VAULT_AUTH_SEED, vault_key.as_ref(), &[v.auth_bump]]];
        if amount > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    Transfer {
                        from: ctx.accounts.vault_usdc.to_account_info(),
                        to: ctx.accounts.owner_usdc.to_account_info(),
                        authority: ctx.accounts.vault_authority.to_account_info(),
                    },
                    seeds,
                ),
                amount,
            )?;
        }
        let v = &mut ctx.accounts.vault;
        if !v.settled {
            v.total_shares = v.total_shares.checked_sub(shares).ok_or(ShieldError::Overflow)?;
        }
        ctx.accounts.position.shares = 0;
        emit!(VaultWithdrawn { vault: vault_key, ts: Clock::get()?.unix_timestamp, owner: ctx.accounts.owner.key(), shares, amount });
        Ok(())
    }

    // ------------------------------------------------------------ cover paid as margin

    pub fn open_margin(ctx: Context<OpenMargin>) -> Result<()> {
        let m = &mut ctx.accounts.margin;
        m.owner = ctx.accounts.owner.key();
        m.restored_total = 0;
        m.bump = ctx.bumps.margin;
        Ok(())
    }

    pub fn margin_withdraw(ctx: Context<MarginWithdraw>, amount: u64) -> Result<()> {
        require!(amount > 0, ShieldError::ZeroAmount);
        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[ctx.bumps.authority]]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.margin_usdc.to_account_info(),
                    to: ctx.accounts.owner_usdc.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
                seeds,
            ),
            amount,
        )
    }

    /// Pays a shield into its owner's margin account, by anyone, from the moment of the touch.
    /// The owner's consent is the SPL delegation of the YES shares to this program's authority, and the
    /// collateral can only go to that owner's margin account. Before resolution the caller supplies the
    /// NO side of each pair (worthless once the market is touched); after a YES resolution none is needed.
    pub fn auto_claim(ctx: Context<AutoClaim>) -> Result<()> {
        let st = ctx.accounts.barrier_market.status;
        require!(st == status::TOUCHED || st == status::RESOLVED_YES, ShieldError::NotTouched);
        require!(!ctx.accounts.shield.claimed, ShieldError::AlreadyClaimed);
        let cover = ctx.accounts.shield.cover;
        let a = &ctx.accounts;
        let delegate: Option<Pubkey> = a.owner_yes.delegate.into();
        require!(
            delegate == Some(a.authority.key()) && a.owner_yes.delegated_amount >= cover && a.owner_yes.amount >= cover,
            ShieldError::NotDelegated
        );
        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[ctx.bumps.authority]]];
        let before = a.authority_usdc.amount;

        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.key(),
                Transfer { from: a.owner_yes.to_account_info(), to: a.escrow_yes.to_account_info(), authority: a.authority.to_account_info() },
                seeds,
            ),
            cover,
        )?;
        if st == status::TOUCHED {
            token::transfer(
                CpiContext::new(
                    a.token_program.key(),
                    Transfer { from: a.funder_no.to_account_info(), to: a.escrow_no.to_account_info(), authority: a.payer.to_account_info() },
                ),
                cover,
            )?;
            pm_amm::cpi::redeem_pair(
                CpiContext::new_with_signer(
                    a.pm_amm_program.key(),
                    pm_amm::cpi::accounts::RedeemPair {
                        signer: a.authority.to_account_info(),
                        market: a.pm_market.to_account_info(),
                        collateral_mint: a.collateral_mint.to_account_info(),
                        yes_mint: a.yes_mint.to_account_info(),
                        no_mint: a.no_mint.to_account_info(),
                        vault: a.pm_vault.to_account_info(),
                        user_yes: a.escrow_yes.to_account_info(),
                        user_no: a.escrow_no.to_account_info(),
                        user_collateral: a.authority_usdc.to_account_info(),
                        token_program: a.token_program.to_account_info(),
                    },
                    seeds,
                ),
                cover,
            )?;
        } else {
            pm_amm::cpi::claim_winnings(
                CpiContext::new_with_signer(
                    a.pm_amm_program.key(),
                    pm_amm::cpi::accounts::ClaimWinnings {
                        signer: a.authority.to_account_info(),
                        market: a.pm_market.to_account_info(),
                        collateral_mint: a.collateral_mint.to_account_info(),
                        yes_mint: a.yes_mint.to_account_info(),
                        no_mint: a.no_mint.to_account_info(),
                        vault: a.pm_vault.to_account_info(),
                        user_yes: a.escrow_yes.to_account_info(),
                        user_no: a.escrow_no.to_account_info(),
                        user_collateral: a.authority_usdc.to_account_info(),
                        token_program: a.token_program.to_account_info(),
                    },
                    seeds,
                ),
                cover,
            )?;
        }

        ctx.accounts.authority_usdc.reload()?;
        let paid = ctx.accounts.authority_usdc.amount.checked_sub(before).ok_or(ShieldError::Overflow)?;
        let a = &ctx.accounts;
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.key(),
                Transfer { from: a.authority_usdc.to_account_info(), to: a.margin_usdc.to_account_info(), authority: a.authority.to_account_info() },
                seeds,
            ),
            paid,
        )?;

        let s = &mut ctx.accounts.shield;
        s.claimed = true;
        s.venue |= PAID_AS_MARGIN;
        let m = &mut ctx.accounts.margin;
        m.restored_total = m.restored_total.checked_add(paid).ok_or(ShieldError::Overflow)?;
        emit!(AutoClaimed { barrier_market: s.barrier_market, ts: Clock::get()?.unix_timestamp, shield: s.key(), owner: s.owner, amount: paid });
        Ok(())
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

// ---------------------------------------------------------------- underwriting vault

#[derive(Accounts)]
#[instruction(vault_id: u64)]
pub struct VaultCreate<'info> {
    #[account(mut, address = config.keeper @ ShieldError::NotKeeper)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = keeper, space = 8 + Vault::INIT_SPACE, seeds = [VAULT_SEED, &vault_id.to_le_bytes()], bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: PDA with no data; signs for the vault and pays pm-AMM rent, so it holds SOL.
    #[account(mut, seeds = [VAULT_AUTH_SEED, vault.key().as_ref()], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(init, payer = keeper, seeds = [VAULT_USDC_SEED, vault.key().as_ref()], bump, token::mint = collateral_mint, token::authority = vault_authority)]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct VaultDeposit<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: PDA; owner of the vault's token accounts.
    #[account(seeds = [VAULT_AUTH_SEED, vault.key().as_ref()], bump = vault.auth_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    /// Created with the series; `init_if_needed` only serves series opened before this account was pinned.
    #[account(init_if_needed, payer = owner, seeds = [VAULT_USDC_SEED, vault.key().as_ref()], bump, token::mint = collateral_mint, token::authority = vault_authority)]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: Account<'info, Mint>,
    #[account(mut, token::mint = config.collateral_mint)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + VaultPosition::INIT_SPACE,
        seeds = [VAULT_POS_SEED, vault.key().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub position: Account<'info, VaultPosition>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct VaultDeploy<'info> {
    #[account(mut, address = config.keeper @ ShieldError::NotKeeper)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: PDA; signs the deposit and pays the LP position's rent.
    #[account(mut, seeds = [VAULT_AUTH_SEED, vault.key().as_ref()], bump = vault.auth_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_USDC_SEED, vault.key().as_ref()], bump, token::mint = config.collateral_mint, token::authority = vault_authority)]
    pub vault_usdc: Account<'info, TokenAccount>,
    pub barrier_market: Account<'info, BarrierMarket>,
    #[account(
        init_if_needed,
        payer = keeper,
        space = 8 + Allocation::INIT_SPACE,
        seeds = [ALLOC_SEED, vault.key().as_ref(), barrier_market.key().as_ref()],
        bump
    )]
    pub allocation: Account<'info, Allocation>,
    /// CHECK: must be the barrier market's pm-AMM market.
    #[account(mut, address = barrier_market.pm_market @ ShieldError::WrongPmMarket)]
    pub pm_market: UncheckedAccount<'info>,
    /// CHECK: must be the configured collateral mint.
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: the pm-AMM market's collateral vault, validated by the pm-AMM.
    #[account(mut)]
    pub pm_vault: UncheckedAccount<'info>,
    /// CHECK: the vault's LP position in this market, created and validated by the pm-AMM.
    #[account(mut)]
    pub lp_position: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    #[account(address = config.pm_amm_program)]
    pub pm_amm_program: Program<'info, PmAmm>,
}

#[derive(Accounts)]
pub struct VaultUnwind<'info> {
    pub submitter: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: receives the allocation account's rent, which it paid.
    #[account(mut, address = config.keeper @ ShieldError::NotKeeper)]
    pub keeper: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: PDA; signs the claims.
    #[account(mut, seeds = [VAULT_AUTH_SEED, vault.key().as_ref()], bump = vault.auth_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_USDC_SEED, vault.key().as_ref()], bump, token::mint = config.collateral_mint, token::authority = vault_authority)]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = yes_mint, token::authority = vault_authority)]
    pub vault_yes: Account<'info, TokenAccount>,
    #[account(mut, token::mint = no_mint, token::authority = vault_authority)]
    pub vault_no: Account<'info, TokenAccount>,
    pub barrier_market: Account<'info, BarrierMarket>,
    #[account(mut, close = keeper, has_one = vault, has_one = barrier_market, seeds = [ALLOC_SEED, vault.key().as_ref(), barrier_market.key().as_ref()], bump = allocation.bump)]
    pub allocation: Account<'info, Allocation>,
    /// CHECK: must be the barrier market's pm-AMM market.
    #[account(mut, address = barrier_market.pm_market @ ShieldError::WrongPmMarket)]
    pub pm_market: UncheckedAccount<'info>,
    /// CHECK: must be the configured collateral mint.
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: the market's YES mint, by its pm-AMM seeds.
    #[account(mut, seeds = [b"yes_mint", pm_market.key().as_ref()], bump, seeds::program = pm_amm_program.key())]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: the market's NO mint, by its pm-AMM seeds.
    #[account(mut, seeds = [b"no_mint", pm_market.key().as_ref()], bump, seeds::program = pm_amm_program.key())]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: the pm-AMM market's collateral vault, validated by the pm-AMM.
    #[account(mut)]
    pub pm_vault: UncheckedAccount<'info>,
    /// CHECK: the vault's LP position, by its pm-AMM seeds, so a caller cannot skip the residual claim.
    #[account(mut, seeds = [b"lp", pm_market.key().as_ref(), vault_authority.key().as_ref()], bump, seeds::program = pm_amm_program.key())]
    pub lp_position: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    #[account(address = config.pm_amm_program)]
    pub pm_amm_program: Program<'info, PmAmm>,
}

#[derive(Accounts)]
pub struct VaultSettle<'info> {
    pub submitter: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: PDA; owner of the vault's token accounts.
    #[account(seeds = [VAULT_AUTH_SEED, vault.key().as_ref()], bump = vault.auth_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(seeds = [VAULT_USDC_SEED, vault.key().as_ref()], bump, token::mint = config.collateral_mint, token::authority = vault_authority)]
    pub vault_usdc: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct VaultWithdraw<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [VAULT_SEED, &vault.vault_id.to_le_bytes()], bump = vault.bump)]
    pub vault: Account<'info, Vault>,
    /// CHECK: PDA; signs the transfer out.
    #[account(seeds = [VAULT_AUTH_SEED, vault.key().as_ref()], bump = vault.auth_bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_USDC_SEED, vault.key().as_ref()], bump, token::mint = config.collateral_mint, token::authority = vault_authority)]
    pub vault_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.collateral_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(mut, close = owner, has_one = owner, has_one = vault, seeds = [VAULT_POS_SEED, vault.key().as_ref(), owner.key().as_ref()], bump = position.bump)]
    pub position: Account<'info, VaultPosition>,
    pub token_program: Program<'info, Token>,
}

// ---------------------------------------------------------------- cover paid as margin

#[derive(Accounts)]
pub struct OpenMargin<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA of this program; owns every margin token account.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(init, payer = owner, space = 8 + MarginAccount::INIT_SPACE, seeds = [MARGIN_SEED, owner.key().as_ref()], bump)]
    pub margin: Account<'info, MarginAccount>,
    #[account(init, payer = owner, seeds = [MARGIN_USDC_SEED, owner.key().as_ref()], bump, token::mint = collateral_mint, token::authority = authority)]
    pub margin_usdc: Account<'info, TokenAccount>,
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MarginWithdraw<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA of this program; signs the transfer out.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(has_one = owner, seeds = [MARGIN_SEED, owner.key().as_ref()], bump = margin.bump)]
    pub margin: Account<'info, MarginAccount>,
    #[account(mut, seeds = [MARGIN_USDC_SEED, owner.key().as_ref()], bump)]
    pub margin_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.collateral_mint)]
    pub owner_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AutoClaim<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA of this program; the YES delegate, and the signer of the redemption.
    #[account(mut, seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    pub barrier_market: Account<'info, BarrierMarket>,
    #[account(mut, has_one = barrier_market)]
    pub shield: Account<'info, Shield>,
    /// CHECK: must be the barrier market's pm-AMM market.
    #[account(address = barrier_market.pm_market @ ShieldError::WrongPmMarket)]
    pub pm_market: UncheckedAccount<'info>,
    /// CHECK: must be the configured collateral mint.
    #[account(address = config.collateral_mint @ ShieldError::WrongCollateralMint)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: the market's YES mint, by its pm-AMM seeds.
    #[account(mut, seeds = [b"yes_mint", pm_market.key().as_ref()], bump, seeds::program = pm_amm_program.key())]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: the market's NO mint, by its pm-AMM seeds.
    #[account(mut, seeds = [b"no_mint", pm_market.key().as_ref()], bump, seeds::program = pm_amm_program.key())]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: the pm-AMM market's collateral vault, validated by the pm-AMM.
    #[account(mut)]
    pub pm_vault: UncheckedAccount<'info>,
    #[account(mut, token::mint = yes_mint, constraint = owner_yes.owner == shield.owner @ ShieldError::WrongYesAccount)]
    pub owner_yes: Account<'info, TokenAccount>,
    #[account(mut, token::mint = yes_mint, token::authority = authority)]
    pub escrow_yes: Account<'info, TokenAccount>,
    #[account(mut, token::mint = no_mint, token::authority = authority)]
    pub escrow_no: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.collateral_mint, token::authority = authority)]
    pub authority_usdc: Account<'info, TokenAccount>,
    /// CHECK: the payer's NO tokens; only read before resolution, and the token program validates it.
    #[account(mut)]
    pub funder_no: UncheckedAccount<'info>,
    #[account(mut, seeds = [MARGIN_SEED, shield.owner.as_ref()], bump = margin.bump)]
    pub margin: Account<'info, MarginAccount>,
    #[account(mut, seeds = [MARGIN_USDC_SEED, shield.owner.as_ref()], bump)]
    pub margin_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    #[account(address = config.pm_amm_program)]
    pub pm_amm_program: Program<'info, PmAmm>,
}
