//! Program invariant tests (SPEC Section 10), run in LiteSVM with the real
//! pm-AMM and Metaplex programs dumped from devnet (tests/fixtures).
//! Build the program first so target/deploy/shield.so is current:
//!   cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/shield/Cargo.toml --sbf-out-dir target/deploy

use anchor_lang::{AnchorSerialize, Discriminator, InstructionData, ToAccountMetas};
use litesvm::LiteSVM;
use pyth_solana_receiver_sdk::price_update::{PriceFeedMessage, PriceUpdateV2, VerificationLevel};
use shield::state::{direction, status, BarrierMarket, Shield as ShieldAcct};
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::Instruction;
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;

const PM_AMM: Pubkey = solana_pubkey::pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const METAPLEX: Pubkey = solana_pubkey::pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const TOKEN_PROGRAM: Pubkey = solana_pubkey::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const SOL_FEED: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39, 0x2a, 0x0d, 0x2f,
    0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
const OTHER_FEED: [u8; 32] = [7u8; 32];
const T0: i64 = 1_800_000_000;
const GRACE: i64 = 600;
const E8: i64 = 100_000_000;
const SPOT: i64 = 150 * E8;
const K_BELOW: u64 = 136 * E8 as u64 + E8 as u64 / 2; // 136.50
const EXPIRY: i64 = T0 + 3600;

fn pk(p: &anchor_lang::prelude::Pubkey) -> Pubkey {
    Pubkey::new_from_array(p.to_bytes())
}
fn apk(p: &Pubkey) -> anchor_lang::prelude::Pubkey {
    anchor_lang::prelude::Pubkey::new_from_array(p.to_bytes())
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    keeper: Keypair,
    mint: Pubkey,
}

fn program_id() -> Pubkey {
    pk(&shield::ID)
}
fn pda(seeds: &[&[u8]], program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(seeds, program).0
}
fn config_pda() -> Pubkey {
    pda(&[b"config"], &program_id())
}
fn authority_pda() -> Pubkey {
    pda(&[b"authority"], &program_id())
}
fn barrier_pda(feed: &[u8; 32], dir: u8, strike_e8: u64, expiry: i64) -> Pubkey {
    pda(&[b"barrier", feed, &[dir], &strike_e8.to_le_bytes(), &expiry.to_le_bytes()], &program_id())
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    c.slot += 10;
    svm.set_sysvar(&c);
    svm.expire_blockhash();
}

fn mint_data(authority: &Pubkey, decimals: u8) -> Vec<u8> {
    let mut d = Vec::with_capacity(82);
    d.extend_from_slice(&1u32.to_le_bytes());
    d.extend_from_slice(authority.as_ref());
    d.extend_from_slice(&0u64.to_le_bytes());
    d.push(decimals);
    d.push(1);
    d.extend_from_slice(&[0u8; 36]);
    d
}

fn token_account_data(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = Vec::with_capacity(165);
    d.extend_from_slice(mint.as_ref());
    d.extend_from_slice(owner.as_ref());
    d.extend_from_slice(&amount.to_le_bytes());
    d.extend_from_slice(&[0u8; 36]); // delegate
    d.push(1); // initialized
    d.extend_from_slice(&[0u8; 12]); // is_native
    d.extend_from_slice(&0u64.to_le_bytes());
    d.extend_from_slice(&[0u8; 36]); // close authority
    d
}

fn set_token_account(svm: &mut LiteSVM, mint: &Pubkey, owner: &Pubkey, amount: u64) -> Pubkey {
    let key = Pubkey::new_unique();
    svm.set_account(
        key,
        Account { lamports: 2_039_280, data: token_account_data(mint, owner, amount), owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();
    key
}

/// Writes a PriceUpdateV2 account owned by the Pyth receiver program.
fn price_account(svm: &mut LiteSVM, feed: [u8; 32], price_e8: i64, exponent: i32, publish_time: i64, full: bool) -> Pubkey {
    let update = PriceUpdateV2 {
        write_authority: anchor_lang::prelude::Pubkey::new_unique(),
        verification_level: if full { VerificationLevel::Full } else { VerificationLevel::Partial { num_signatures: 5 } },
        price_message: PriceFeedMessage {
            feed_id: feed,
            price: price_e8,
            conf: 1_000_000,
            exponent,
            publish_time,
            prev_publish_time: publish_time - 1,
            ema_price: price_e8,
            ema_conf: 1_000_000,
        },
        posted_slot: 1,
    };
    let mut data = PriceUpdateV2::DISCRIMINATOR.to_vec();
    update.serialize(&mut data).unwrap();
    let key = Pubkey::new_unique();
    svm.set_account(
        key,
        Account { lamports: 10_000_000, data, owner: pk(&pyth_solana_receiver_sdk::ID), executable: false, rent_epoch: 0 },
    )
    .unwrap();
    key
}

fn send(svm: &mut LiteSVM, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> Result<(), String> {
    let mut all: Vec<&Keypair> = vec![payer];
    all.extend_from_slice(signers);
    let tx = Transaction::new_signed_with_payer(ixs, Some(&payer.pubkey()), &all, svm.latest_blockhash());
    let r = svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")));
    svm.expire_blockhash();
    r
}

fn expect_err(r: Result<(), String>, needle: &str) {
    match r {
        Ok(()) => panic!("expected failure containing {needle:?}, but the transaction succeeded"),
        Err(e) => assert!(e.contains(needle), "expected {needle:?} in error, got:\n{e}"),
    }
}

fn cu_limit(units: u32) -> Instruction {
    // ComputeBudgetInstruction::SetComputeUnitLimit = tag 2 + u32 LE
    let mut data = vec![2u8];
    data.extend_from_slice(&units.to_le_bytes());
    Instruction { program_id: solana_pubkey::pubkey!("ComputeBudget111111111111111111111111111111"), accounts: vec![], data }
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(program_id(), "../../target/deploy/shield.so").expect("build shield.so first");
    svm.add_program_from_file(PM_AMM, "tests/fixtures/pm_amm.so").unwrap();
    svm.add_program_from_file(METAPLEX, "tests/fixtures/mpl_token_metadata.so").unwrap();
    let admin = Keypair::new();
    let keeper = Keypair::new();
    svm.airdrop(&admin.pubkey(), 100_000_000_000).unwrap();
    svm.airdrop(&keeper.pubkey(), 100_000_000_000).unwrap();
    svm.airdrop(&authority_pda(), 10_000_000_000).unwrap();
    let mint = Pubkey::new_unique();
    svm.set_account(
        mint,
        Account { lamports: 1_461_600, data: mint_data(&admin.pubkey(), 6), owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();
    set_time(&mut svm, T0);

    let ix = Instruction {
        program_id: program_id(),
        accounts: shield::accounts::Initialize {
            admin: apk(&admin.pubkey()),
            config: apk(&config_pda()),
            collateral_mint: apk(&mint),
            pm_amm_program: apk(&PM_AMM),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None)
        .into_iter()
        .map(meta)
        .collect(),
        data: shield::instruction::Initialize { keeper: apk(&keeper.pubkey()), touch_grace_secs: GRACE }.data(),
    };
    let a = admin.insecure_clone();
    send(&mut svm, &[ix], &a, &[]).expect("initialize");
    Env { svm, admin, keeper, mint }
}

fn meta(m: anchor_lang::prelude::AccountMeta) -> solana_instruction::AccountMeta {
    solana_instruction::AccountMeta { pubkey: pk(&m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable }
}

struct Created {
    barrier: Pubkey,
    pm_market: Pubkey,
}

fn pm_accounts(barrier: &Pubkey) -> (u64, Pubkey, Pubkey, Pubkey, Pubkey, Pubkey, Pubkey) {
    let id = shield::state::pm_market_id(&apk(barrier));
    let market = pda(&[b"market", &id.to_le_bytes()], &PM_AMM);
    let yes = pda(&[b"yes_mint", market.as_ref()], &PM_AMM);
    let no = pda(&[b"no_mint", market.as_ref()], &PM_AMM);
    let vault = pda(&[b"vault", market.as_ref()], &PM_AMM);
    let ym = pda(&[b"metadata", METAPLEX.as_ref(), yes.as_ref()], &METAPLEX);
    let nm = pda(&[b"metadata", METAPLEX.as_ref(), no.as_ref()], &METAPLEX);
    (id, market, yes, no, vault, ym, nm)
}

fn create_ix(env: &Env, signer: &Pubkey, feed: [u8; 32], dir: u8, strike: u64, expiry: i64, price_acct: Pubkey) -> (Instruction, Created) {
    let barrier = barrier_pda(&feed, dir, strike, expiry);
    let (_, market, yes, no, vault, ym, nm) = pm_accounts(&barrier);
    let accounts = shield::accounts::CreateMarket {
        keeper: apk(signer),
        config: apk(&config_pda()),
        authority: apk(&authority_pda()),
        barrier_market: apk(&barrier),
        price_update: apk(&price_acct),
        pm_market: apk(&market),
        collateral_mint: apk(&env.mint),
        yes_mint: apk(&yes),
        no_mint: apk(&no),
        vault: apk(&vault),
        yes_metadata: apk(&ym),
        no_metadata: apk(&nm),
        token_metadata_program: apk(&METAPLEX),
        system_program: anchor_lang::system_program::ID,
        token_program: apk(&TOKEN_PROGRAM),
        rent: apk(&solana_pubkey::pubkey!("SysvarRent111111111111111111111111111111111")),
        pm_amm_program: apk(&PM_AMM),
    };
    let ix = Instruction {
        program_id: program_id(),
        accounts: accounts.to_account_metas(None).into_iter().map(meta).collect(),
        data: shield::instruction::CreateMarket {
            feed_id: feed,
            direction: dir,
            strike_e8: strike,
            expiry_ts: expiry,
            initial_price_bps: 300,
            name: "SOL test".to_string(),
        }
        .data(),
    };
    (ix, Created { barrier, pm_market: market })
}

/// Creates a Below market at K = 136.50 expiring at EXPIRY, with spot 150 published at T0.
fn create_default(env: &mut Env) -> Created {
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let keeper = env.keeper.insecure_clone();
    let (ix, c) = create_ix(env, &keeper.pubkey(), SOL_FEED, direction::BELOW, K_BELOW, EXPIRY, price);
    send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]).expect("create_market");
    c
}

fn touch(env: &mut Env, barrier: &Pubkey, price_acct: Pubkey, payer: &Keypair) -> Result<(), String> {
    let ix = Instruction {
        program_id: program_id(),
        accounts: shield::accounts::Touch {
            submitter: apk(&payer.pubkey()),
            config: apk(&config_pda()),
            barrier_market: apk(barrier),
            price_update: apk(&price_acct),
        }
        .to_account_metas(None)
        .into_iter()
        .map(meta)
        .collect(),
        data: shield::instruction::Touch {}.data(),
    };
    send(&mut env.svm, &[ix], payer, &[])
}

fn touch_with(env: &mut Env, barrier: &Pubkey, feed: [u8; 32], price_e8: i64, expo: i32, publish: i64, full: bool) -> Result<(), String> {
    let p = price_account(&mut env.svm, feed, price_e8, expo, publish, full);
    let payer = env.keeper.insecure_clone();
    touch(env, barrier, p, &payer)
}

fn resolve(env: &mut Env, c: &Created) -> Result<(), String> {
    let ix = Instruction {
        program_id: program_id(),
        accounts: shield::accounts::Resolve {
            submitter: apk(&env.keeper.pubkey()),
            config: apk(&config_pda()),
            authority: apk(&authority_pda()),
            barrier_market: apk(&c.barrier),
            pm_market: apk(&c.pm_market),
            pm_amm_program: apk(&PM_AMM),
        }
        .to_account_metas(None)
        .into_iter()
        .map(meta)
        .collect(),
        data: shield::instruction::Resolve {}.data(),
    };
    let payer = env.keeper.insecure_clone();
    send(&mut env.svm, &[ix], &payer, &[])
}

fn record(env: &mut Env, c: &Created, owner: &Keypair, owner_yes: Pubkey, shield_id: u64, cover: u64) -> Result<(), String> {
    let shield_pda = pda(&[b"shield", c.barrier.as_ref(), owner.pubkey().as_ref(), &shield_id.to_le_bytes()], &program_id());
    let ix = Instruction {
        program_id: program_id(),
        accounts: shield::accounts::RecordShield {
            owner: apk(&owner.pubkey()),
            config: apk(&config_pda()),
            barrier_market: apk(&c.barrier),
            shield: apk(&shield_pda),
            owner_yes: apk(&owner_yes),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None)
        .into_iter()
        .map(meta)
        .collect(),
        data: shield::instruction::RecordShield { shield_id, cover, premium_paid: 1_000_000, venue: 0, position_ref: [0u8; 32] }.data(),
    };
    send(&mut env.svm, &[ix], owner, &[])
}

fn barrier_state(env: &Env, barrier: &Pubkey) -> BarrierMarket {
    let a = env.svm.get_account(barrier).unwrap();
    anchor_lang::AccountDeserialize::try_deserialize(&mut a.data.as_slice()).unwrap()
}

fn yes_mint_of(c: &Created) -> Pubkey {
    pda(&[b"yes_mint", c.pm_market.as_ref()], &PM_AMM)
}

// ---------------------------------------------------------------- create_market

#[test]
fn create_market_happy_path_sets_pm_authority_to_pda() {
    let mut env = setup();
    let c = create_default(&mut env);
    let b = barrier_state(&env, &c.barrier);
    assert_eq!(b.status, status::OPEN);
    assert_eq!(b.open_ts, T0);
    assert_eq!(b.expiry_ts, EXPIRY);
    assert_eq!(pk(&b.pm_market), c.pm_market);
    // pm-AMM Market layout: 8-byte discriminator, then authority.
    let m = env.svm.get_account(&c.pm_market).unwrap();
    assert_eq!(&m.data[8..40], authority_pda().as_ref());
}

#[test]
fn create_market_rejects_non_keeper() {
    let mut env = setup();
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 10_000_000_000).unwrap();
    let (ix, _) = create_ix(&env, &stranger.pubkey(), SOL_FEED, direction::BELOW, K_BELOW, EXPIRY, price);
    expect_err(send(&mut env.svm, &[cu_limit(1_400_000), ix], &stranger, &[]), "NotKeeper");
}

#[test]
fn create_market_rejects_expiry_under_300s() {
    let mut env = setup();
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let keeper = env.keeper.insecure_clone();
    let (ix, _) = create_ix(&env, &keeper.pubkey(), SOL_FEED, direction::BELOW, K_BELOW, T0 + 299, price);
    expect_err(send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]), "ExpiryTooSoon");
}

#[test]
fn create_market_rejects_strike_on_wrong_side() {
    let mut env = setup();
    let keeper = env.keeper.insecure_clone();
    // Below with K above spot.
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let (ix, _) = create_ix(&env, &keeper.pubkey(), SOL_FEED, direction::BELOW, 151 * E8 as u64, EXPIRY, price);
    expect_err(send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]), "StrikeWrongSide");
    // Above with K below spot.
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let (ix, _) = create_ix(&env, &keeper.pubkey(), SOL_FEED, direction::ABOVE, 149 * E8 as u64, EXPIRY, price);
    expect_err(send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]), "StrikeWrongSide");
    // Below with K equal to spot: already touchable.
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let (ix, _) = create_ix(&env, &keeper.pubkey(), SOL_FEED, direction::BELOW, SPOT as u64, EXPIRY, price);
    expect_err(send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]), "StrikeWrongSide");
}

#[test]
fn create_market_rejects_stale_price() {
    let mut env = setup();
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0 - 61, true);
    let keeper = env.keeper.insecure_clone();
    let (ix, _) = create_ix(&env, &keeper.pubkey(), SOL_FEED, direction::BELOW, K_BELOW, EXPIRY, price);
    expect_err(send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]), "PriceTooOld");
}

// ---------------------------------------------------------------- touch

#[test]
fn touch_rejects_wrong_feed() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    expect_err(touch_with(&mut env, &c.barrier, OTHER_FEED, 130 * E8, -8, T0 + 50, true), "WrongFeed");
}

#[test]
fn touch_rejects_publish_time_before_open() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 - 1, true), "OutsideWindow");
}

#[test]
fn touch_rejects_publish_time_after_expiry() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, EXPIRY + 10);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, EXPIRY + 1, true), "OutsideWindow");
}

#[test]
fn touch_rejects_after_grace() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, EXPIRY + GRACE + 1);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, EXPIRY - 5, true), "GraceExpired");
}

#[test]
fn touch_rejects_price_short_of_strike() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, K_BELOW as i64 + 1, -8, T0 + 50, true), "StrikeNotReached");
}

#[test]
fn touch_rejects_partial_verification() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, false), "NotFullyVerified");
}

#[test]
fn touch_rejects_other_exponent() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 13 * E8, -7, T0 + 50, true), "BadExponent");
}

#[test]
fn touch_rejects_second_touch() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 129 * E8, -8, T0 + 60, true), "MarketNotOpen");
}

#[test]
fn touch_accepts_price_exactly_at_strike() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, K_BELOW as i64, -8, T0 + 50, true).unwrap();
    let b = barrier_state(&env, &c.barrier);
    assert_eq!(b.status, status::TOUCHED);
    assert_eq!(b.touch_price_e8, K_BELOW as i64);
    assert_eq!(b.touch_publish_time, T0 + 50);
    assert_eq!(pk(&b.touched_by), env.keeper.pubkey());
}

#[test]
fn touch_accepts_late_proof_inside_grace() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, EXPIRY + GRACE);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, EXPIRY, true).unwrap();
    assert_eq!(barrier_state(&env, &c.barrier).status, status::TOUCHED);
}

#[test]
fn touch_above_market_needs_price_at_or_above_strike() {
    let mut env = setup();
    let keeper = env.keeper.insecure_clone();
    let k_above = 165 * E8 as u64;
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let (ix, c) = create_ix(&env, &keeper.pubkey(), SOL_FEED, direction::ABOVE, k_above, EXPIRY, price);
    send(&mut env.svm, &[cu_limit(1_400_000), ix], &keeper, &[]).unwrap();
    set_time(&mut env.svm, T0 + 100);
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, k_above as i64 - 1, -8, T0 + 50, true), "StrikeNotReached");
    touch_with(&mut env, &c.barrier, SOL_FEED, k_above as i64, -8, T0 + 51, true).unwrap();
}

// ---------------------------------------------------------------- resolve

#[test]
fn resolve_rejects_before_expiry() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, EXPIRY);
    expect_err(resolve(&mut env, &c), "NotExpired");
}

#[test]
fn resolve_rejects_untouched_inside_grace() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, EXPIRY + GRACE);
    expect_err(resolve(&mut env, &c), "InGracePeriod");
}

#[test]
fn resolve_touched_yes_at_expiry_plus_one_and_rejects_second_resolve() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    set_time(&mut env.svm, EXPIRY + 1);
    resolve(&mut env, &c).unwrap();
    assert_eq!(barrier_state(&env, &c.barrier).status, status::RESOLVED_YES);
    expect_err(resolve(&mut env, &c), "AlreadyResolved");
}

#[test]
fn resolve_untouched_no_after_grace() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, EXPIRY + GRACE + 1);
    resolve(&mut env, &c).unwrap();
    assert_eq!(barrier_state(&env, &c.barrier).status, status::RESOLVED_NO);
    // A late touch can no longer flip it.
    expect_err(touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, EXPIRY - 1, true), "MarketNotOpen");
}

// ---------------------------------------------------------------- record_shield

fn funded_owner(env: &mut Env) -> Keypair {
    let owner = Keypair::new();
    env.svm.airdrop(&owner.pubkey(), 1_000_000_000).unwrap();
    owner
}

#[test]
fn record_shield_accepts_and_counts_cover() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 10_000_000);
    record(&mut env, &c, &owner, yes, 1, 10_000_000).unwrap();
    let b = barrier_state(&env, &c.barrier);
    assert_eq!(b.total_cover, 10_000_000);
    assert_eq!(b.shield_count, 1);
    let shield_pda = pda(&[b"shield", c.barrier.as_ref(), owner.pubkey().as_ref(), &1u64.to_le_bytes()], &program_id());
    let s: ShieldAcct = anchor_lang::AccountDeserialize::try_deserialize(&mut env.svm.get_account(&shield_pda).unwrap().data.as_slice()).unwrap();
    assert_eq!(s.cover, 10_000_000);
    assert!(!s.claimed);
}

#[test]
fn record_shield_rejects_yes_balance_below_cover() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 9_999_999);
    expect_err(record(&mut env, &c, &owner, yes, 1, 10_000_000), "InsufficientYes");
}

#[test]
fn record_shield_rejects_someone_elses_or_wrong_mint_account() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let other = Keypair::new();
    let theirs = set_token_account(&mut env.svm, &yes_mint_of(&c), &other.pubkey(), 50_000_000);
    expect_err(record(&mut env, &c, &owner, theirs, 1, 10_000_000), "WrongYesAccount");
    let mint = env.mint;
    let wrong_mint = set_token_account(&mut env.svm, &mint, &owner.pubkey(), 50_000_000);
    expect_err(record(&mut env, &c, &owner, wrong_mint, 2, 10_000_000), "WrongYesAccount");
}

#[test]
fn record_shield_rejects_zero_cover() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 10_000_000);
    expect_err(record(&mut env, &c, &owner, yes, 1, 0), "ZeroCover");
}

#[test]
fn record_shield_rejects_market_not_open() {
    let mut env = setup();
    let c = create_default(&mut env);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 10_000_000);
    expect_err(record(&mut env, &c, &owner, yes, 1, 10_000_000), "MarketNotOpen");
}

#[test]
fn admin_is_recorded() {
    let env = setup();
    let a = env.svm.get_account(&config_pda()).unwrap();
    let cfg: shield::state::Config = anchor_lang::AccountDeserialize::try_deserialize(&mut a.data.as_slice()).unwrap();
    assert_eq!(pk(&cfg.admin), env.admin.pubkey());
    assert_eq!(pk(&cfg.keeper), env.keeper.pubkey());
    assert_eq!(cfg.touch_grace_secs, GRACE);
}

// ---------------------------------------------------------------- mark_claimed (instant claim)

fn mark_claimed(env: &mut Env, c: &Created, owner: &Keypair, shield_id: u64) -> Result<(), String> {
    let shield_pda = pda(&[b"shield", c.barrier.as_ref(), owner.pubkey().as_ref(), &shield_id.to_le_bytes()], &program_id());
    let ix = Instruction {
        program_id: program_id(),
        accounts: shield::accounts::MarkClaimed { owner: apk(&owner.pubkey()), barrier_market: apk(&c.barrier), shield: apk(&shield_pda) }
            .to_account_metas(None)
            .into_iter()
            .map(meta)
            .collect(),
        data: shield::instruction::MarkClaimed {}.data(),
    };
    send(&mut env.svm, &[ix, cu_limit(60_000 + shield_id as u32)], owner, &[])
}

fn shield_state(env: &Env, c: &Created, owner: &Keypair, shield_id: u64) -> ShieldAcct {
    let shield_pda = pda(&[b"shield", c.barrier.as_ref(), owner.pubkey().as_ref(), &shield_id.to_le_bytes()], &program_id());
    anchor_lang::AccountDeserialize::try_deserialize(&mut env.svm.get_account(&shield_pda).unwrap().data.as_slice()).unwrap()
}

#[test]
fn mark_claimed_rejects_an_open_market() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 10_000_000);
    record(&mut env, &c, &owner, yes, 1, 10_000_000).unwrap();
    expect_err(mark_claimed(&mut env, &c, &owner, 1), "NotTouched");
    assert!(!shield_state(&env, &c, &owner, 1).claimed);
}

#[test]
fn mark_claimed_is_allowed_from_the_touch_before_expiry_and_only_once() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 10_000_000);
    record(&mut env, &c, &owner, yes, 1, 10_000_000).unwrap();
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    assert_eq!(barrier_state(&env, &c.barrier).status, status::TOUCHED);
    mark_claimed(&mut env, &c, &owner, 1).unwrap();
    assert!(shield_state(&env, &c, &owner, 1).claimed);
    let again = mark_claimed(&mut env, &c, &owner, 1);
    assert!(again.is_err(), "a second claim must fail");
}

#[test]
fn mark_claimed_rejects_someone_elses_shield() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let thief = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 10_000_000);
    record(&mut env, &c, &owner, yes, 1, 10_000_000).unwrap();
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    // The thief signs but names the owner's shield.
    let shield_pda = pda(&[b"shield", c.barrier.as_ref(), owner.pubkey().as_ref(), &1u64.to_le_bytes()], &program_id());
    let ix = Instruction {
        program_id: program_id(),
        accounts: shield::accounts::MarkClaimed { owner: apk(&thief.pubkey()), barrier_market: apk(&c.barrier), shield: apk(&shield_pda) }
            .to_account_metas(None)
            .into_iter()
            .map(meta)
            .collect(),
        data: shield::instruction::MarkClaimed {}.data(),
    };
    assert!(send(&mut env.svm, &[ix], &thief, &[]).is_err());
    assert!(!shield_state(&env, &c, &owner, 1).claimed);
}
