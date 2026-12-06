use anchor_lang::prelude::*;
use pyth_solana_receiver_sdk::price_update::PriceUpdateV2;

declare_id!("8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ");

// CPI client for the pm-AMM, generated from idls/pm_amm.json.
declare_program!(pm_amm);

use pm_amm::program::PmAmm;

pub const AUTHORITY_SEED: &[u8] = b"authority";

#[program]
pub mod shield {
    use super::*;

    /// Spike S1/S3: read a posted Pyth price update and log its fields.
    pub fn spike_log_price(ctx: Context<SpikeLogPrice>) -> Result<()> {
        let u = &ctx.accounts.price_update;
        let m = &u.price_message;
        msg!(
            "feed={:?} price={} conf={} expo={} publish_time={} level={:?}",
            m.feed_id,
            m.price,
            m.conf,
            m.exponent,
            m.publish_time,
            u.verification_level
        );
        Ok(())
    }

    /// Spike S2: create a pm-AMM market whose authority is this program's PDA.
    /// The Authority PDA pays the rent, so it must hold SOL.
    pub fn spike_create_market(
        ctx: Context<SpikeCreateMarket>,
        market_id: u64,
        end_ts: i64,
        name: String,
        initial_price_bps: u16,
    ) -> Result<()> {
        let bump = ctx.bumps.authority;
        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[bump]]];
        let a = &ctx.accounts;
        let cpi = CpiContext::new_with_signer(
            a.pm_amm_program.key(),
            pm_amm::cpi::accounts::InitializeMarket {
                authority: a.authority.to_account_info(),
                market: a.market.to_account_info(),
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
        pm_amm::cpi::initialize_market(cpi, market_id, end_ts, name, initial_price_bps)
    }

    /// Spike S2: resolve a pm-AMM market by CPI, signed by the Authority PDA.
    pub fn spike_resolve(ctx: Context<SpikeResolve>, yes: bool) -> Result<()> {
        let bump = ctx.bumps.authority;
        let seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[bump]]];
        let cpi = CpiContext::new_with_signer(
            ctx.accounts.pm_amm_program.key(),
            pm_amm::cpi::accounts::ResolveMarket {
                signer: ctx.accounts.authority.to_account_info(),
                market: ctx.accounts.market.to_account_info(),
            },
            seeds,
        );
        let side = if yes { pm_amm::types::Side::Yes } else { pm_amm::types::Side::No };
        pm_amm::cpi::resolve_market(cpi, side)
    }
}

#[derive(Accounts)]
pub struct SpikeLogPrice<'info> {
    pub price_update: Account<'info, PriceUpdateV2>,
}

#[derive(Accounts)]
pub struct SpikeCreateMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: PDA of this program; signs the CPI and pays the pm-AMM rent.
    #[account(mut, seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM.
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
    /// CHECK: SPL token program, checked by the pm-AMM.
    pub token_program: UncheckedAccount<'info>,
    pub rent: Sysvar<'info, Rent>,
    pub pm_amm_program: Program<'info, PmAmm>,
}

#[derive(Accounts)]
pub struct SpikeResolve<'info> {
    /// CHECK: PDA of this program; signs the CPI.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: UncheckedAccount<'info>,
    /// CHECK: validated by the pm-AMM.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    pub pm_amm_program: Program<'info, PmAmm>,
}
