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
    record_from(env, c, owner, owner_yes, shield_id, cover, 0)
}

fn record_from(env: &mut Env, c: &Created, owner: &Keypair, owner_yes: Pubkey, shield_id: u64, cover: u64, venue: u8) -> Result<(), String> {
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
        data: shield::instruction::RecordShield { shield_id, cover, premium_paid: 1_000_000, venue, position_ref: [0u8; 32] }.data(),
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

// ---------------------------------------------------------------- vault, margin accounts, auto-claim

const ATA_PROGRAM: Pubkey = solana_pubkey::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const DAO: Pubkey = solana_pubkey::pubkey!("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
const SYSTEM: Pubkey = solana_pubkey::pubkey!("11111111111111111111111111111111");
const USDC: u64 = 1_000_000;
const CLOSE: i64 = T0 + 600;
const SETTLE: i64 = EXPIRY + GRACE + 60;

fn am(pubkey: Pubkey, is_signer: bool, is_writable: bool) -> solana_instruction::AccountMeta {
    solana_instruction::AccountMeta { pubkey, is_signer, is_writable }
}
fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    pda(&[owner.as_ref(), TOKEN_PROGRAM.as_ref(), mint.as_ref()], &ATA_PROGRAM)
}
fn put_token(svm: &mut LiteSVM, key: Pubkey, mint: &Pubkey, owner: &Pubkey, amount: u64) {
    svm.set_account(
        key,
        Account { lamports: 2_039_280, data: token_account_data(mint, owner, amount), owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();
}
fn balance(env: &Env, key: &Pubkey) -> u64 {
    let a = env.svm.get_account(key).unwrap();
    u64::from_le_bytes(a.data[64..72].try_into().unwrap())
}
fn ix_of<A: ToAccountMetas, D: InstructionData>(accounts: A, data: D) -> Instruction {
    Instruction { program_id: program_id(), accounts: accounts.to_account_metas(None).into_iter().map(meta).collect(), data: data.data() }
}

fn pm_deposit_ix(signer: &Pubkey, market: &Pubkey, mint: &Pubkey, user_collateral: &Pubkey, amount: u64) -> Instruction {
    let mut data = vec![245, 99, 59, 25, 151, 71, 233, 249];
    data.extend_from_slice(&amount.to_le_bytes());
    Instruction {
        program_id: PM_AMM,
        accounts: vec![
            am(*signer, true, true),
            am(*market, false, true),
            am(*mint, false, false),
            am(pda(&[b"vault", market.as_ref()], &PM_AMM), false, true),
            am(*user_collateral, false, true),
            am(pda(&[b"lp", market.as_ref(), signer.as_ref()], &PM_AMM), false, true),
            am(SYSTEM, false, false),
            am(TOKEN_PROGRAM, false, false),
        ],
        data,
    }
}

/// dir: 0 = USDC to YES, 1 = USDC to NO.
fn pm_swap_ix(env: &Env, signer: &Pubkey, market: &Pubkey, usdc: &Pubkey, yes: &Pubkey, no: &Pubkey, dir: u8, amount: u64) -> Instruction {
    let mut data = vec![248, 198, 158, 145, 225, 117, 135, 200, dir];
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&0u64.to_le_bytes());
    Instruction {
        program_id: PM_AMM,
        accounts: vec![
            am(*signer, true, true),
            am(*market, false, true),
            am(env.mint, false, false),
            am(pda(&[b"yes_mint", market.as_ref()], &PM_AMM), false, true),
            am(pda(&[b"no_mint", market.as_ref()], &PM_AMM), false, true),
            am(pda(&[b"vault", market.as_ref()], &PM_AMM), false, true),
            am(*usdc, false, true),
            am(*yes, false, true),
            am(*no, false, true),
            am(ata(&DAO, &env.mint), false, true),
            am(ata(&authority_pda(), &env.mint), false, true),
            am(TOKEN_PROGRAM, false, false),
        ],
        data,
    }
}

/// Default market, created and seeded by the keeper in one transaction, as the keeper does on devnet.
fn create_seeded(env: &mut Env, seed: u64) -> Created {
    let mint = env.mint;
    if env.svm.get_account(&ata(&DAO, &mint)).is_none() {
        put_token(&mut env.svm, ata(&DAO, &mint), &mint, &DAO, 0);
        put_token(&mut env.svm, ata(&authority_pda(), &mint), &mint, &authority_pda(), 0);
    }
    let price = price_account(&mut env.svm, SOL_FEED, SPOT, -8, T0, true);
    let keeper = env.keeper.insecure_clone();
    let (ix, c) = create_ix(env, &keeper.pubkey(), SOL_FEED, direction::BELOW, K_BELOW, EXPIRY, price);
    let usdc = set_token_account(&mut env.svm, &mint, &keeper.pubkey(), seed);
    let dep = pm_deposit_ix(&keeper.pubkey(), &c.pm_market, &mint, &usdc, seed);
    send(&mut env.svm, &[cu_limit(1_400_000), ix, dep], &keeper, &[]).expect("create and seed");
    c
}

struct Wallet {
    kp: Keypair,
    usdc: Pubkey,
    yes: Pubkey,
    no: Pubkey,
}

/// A funded wallet with token accounts for the market's two sides.
fn wallet(env: &mut Env, c: &Created, usdc: u64) -> Wallet {
    let kp = Keypair::new();
    env.svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
    let mint = env.mint;
    let usdc = set_token_account(&mut env.svm, &mint, &kp.pubkey(), usdc);
    let yes = set_token_account(&mut env.svm, &pda(&[b"yes_mint", c.pm_market.as_ref()], &PM_AMM), &kp.pubkey(), 0);
    let no = set_token_account(&mut env.svm, &pda(&[b"no_mint", c.pm_market.as_ref()], &PM_AMM), &kp.pubkey(), 0);
    Wallet { kp, usdc, yes, no }
}

fn buy(env: &mut Env, c: &Created, w: &Wallet, dir: u8, amount: u64) {
    let ix = pm_swap_ix(env, &w.kp.pubkey(), &c.pm_market, &w.usdc, &w.yes, &w.no, dir, amount);
    send(&mut env.svm, &[cu_limit(1_400_000), ix], &w.kp, &[]).expect("swap");
}

struct V {
    vault: Pubkey,
    auth: Pubkey,
    usdc: Pubkey,
}

fn vault_usdc_pda(vault: &Pubkey) -> Pubkey {
    pda(&[b"vault_usdc", vault.as_ref()], &program_id())
}

fn vault_keys(id: u64) -> (Pubkey, Pubkey) {
    let vault = pda(&[b"vault", &id.to_le_bytes()], &program_id());
    (vault, pda(&[b"vault_auth", vault.as_ref()], &program_id()))
}

fn vault_create_as(env: &mut Env, signer: &Keypair, id: u64, close: i64, settle: i64) -> Result<V, String> {
    let (vault, auth) = vault_keys(id);
    let ix = ix_of(
        shield::accounts::VaultCreate {
            keeper: apk(&signer.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&vault),
            vault_authority: apk(&auth),
            vault_usdc: apk(&vault_usdc_pda(&vault)),
            collateral_mint: apk(&env.mint),
            token_program: apk(&TOKEN_PROGRAM),
            system_program: anchor_lang::system_program::ID,
        },
        shield::instruction::VaultCreate { vault_id: id, deposits_close_ts: close, settle_ts: settle, rent_lamports: 50_000_000 },
    );
    send(&mut env.svm, &[ix], signer, &[])?;
    Ok(V { vault, auth, usdc: vault_usdc_pda(&vault) })
}

fn vault_create(env: &mut Env, settle: i64) -> V {
    let k = env.keeper.insecure_clone();
    vault_create_as(env, &k, 1, CLOSE, settle).expect("vault_create")
}

fn vpos(v: &V, owner: &Pubkey) -> Pubkey {
    pda(&[b"vpos", v.vault.as_ref(), owner.as_ref()], &program_id())
}

fn vault_deposit(env: &mut Env, v: &V, owner: &Keypair, owner_usdc: Pubkey, amount: u64) -> Result<(), String> {
    let ix = ix_of(
        shield::accounts::VaultDeposit {
            owner: apk(&owner.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&v.vault),
            vault_authority: apk(&v.auth),
            vault_usdc: apk(&v.usdc),
            collateral_mint: apk(&env.mint),
            owner_usdc: apk(&owner_usdc),
            position: apk(&vpos(v, &owner.pubkey())),
            token_program: apk(&TOKEN_PROGRAM),
            system_program: anchor_lang::system_program::ID,
        },
        shield::instruction::VaultDeposit { amount },
    );
    send(&mut env.svm, &[ix], owner, &[])
}

fn vault_withdraw(env: &mut Env, v: &V, owner: &Keypair, owner_usdc: Pubkey) -> Result<(), String> {
    let ix = ix_of(
        shield::accounts::VaultWithdraw {
            owner: apk(&owner.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&v.vault),
            vault_authority: apk(&v.auth),
            vault_usdc: apk(&v.usdc),
            owner_usdc: apk(&owner_usdc),
            position: apk(&vpos(v, &owner.pubkey())),
            token_program: apk(&TOKEN_PROGRAM),
        },
        shield::instruction::VaultWithdraw {},
    );
    send(&mut env.svm, &[ix], owner, &[])
}

fn vault_deploy(env: &mut Env, v: &V, c: &Created, signer: &Keypair, amount: u64) -> Result<(), String> {
    let ix = ix_of(
        shield::accounts::VaultDeploy {
            keeper: apk(&signer.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&v.vault),
            vault_authority: apk(&v.auth),
            vault_usdc: apk(&v.usdc),
            barrier_market: apk(&c.barrier),
            allocation: apk(&pda(&[b"alloc", v.vault.as_ref(), c.barrier.as_ref()], &program_id())),
            pm_market: apk(&c.pm_market),
            collateral_mint: apk(&env.mint),
            pm_vault: apk(&pda(&[b"vault", c.pm_market.as_ref()], &PM_AMM)),
            lp_position: apk(&pda(&[b"lp", c.pm_market.as_ref(), v.auth.as_ref()], &PM_AMM)),
            token_program: apk(&TOKEN_PROGRAM),
            system_program: anchor_lang::system_program::ID,
            pm_amm_program: apk(&PM_AMM),
        },
        shield::instruction::VaultDeploy { amount },
    );
    send(&mut env.svm, &[cu_limit(1_400_000), ix], signer, &[])
}

/// Returns the vault's YES and NO accounts for the market, created on first use.
fn vault_sides(env: &mut Env, v: &V, c: &Created) -> (Pubkey, Pubkey) {
    let y = set_token_account(&mut env.svm, &pda(&[b"yes_mint", c.pm_market.as_ref()], &PM_AMM), &v.auth, 0);
    let n = set_token_account(&mut env.svm, &pda(&[b"no_mint", c.pm_market.as_ref()], &PM_AMM), &v.auth, 0);
    (y, n)
}

fn vault_unwind_with(env: &mut Env, v: &V, c: &Created, sides: (Pubkey, Pubkey), lp: Pubkey) -> Result<(), String> {
    let payer = Keypair::new();
    env.svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let ix = ix_of(
        shield::accounts::VaultUnwind {
            submitter: apk(&payer.pubkey()),
            config: apk(&config_pda()),
            keeper: apk(&env.keeper.pubkey()),
            vault: apk(&v.vault),
            vault_authority: apk(&v.auth),
            vault_usdc: apk(&v.usdc),
            vault_yes: apk(&sides.0),
            vault_no: apk(&sides.1),
            barrier_market: apk(&c.barrier),
            allocation: apk(&pda(&[b"alloc", v.vault.as_ref(), c.barrier.as_ref()], &program_id())),
            pm_market: apk(&c.pm_market),
            collateral_mint: apk(&env.mint),
            yes_mint: apk(&pda(&[b"yes_mint", c.pm_market.as_ref()], &PM_AMM)),
            no_mint: apk(&pda(&[b"no_mint", c.pm_market.as_ref()], &PM_AMM)),
            pm_vault: apk(&pda(&[b"vault", c.pm_market.as_ref()], &PM_AMM)),
            lp_position: apk(&lp),
            token_program: apk(&TOKEN_PROGRAM),
            pm_amm_program: apk(&PM_AMM),
        },
        shield::instruction::VaultUnwind {},
    );
    send(&mut env.svm, &[cu_limit(1_400_000), ix], &payer, &[])
}

fn vault_unwind(env: &mut Env, v: &V, c: &Created) -> Result<(), String> {
    let sides = vault_sides(env, v, c);
    let lp = pda(&[b"lp", c.pm_market.as_ref(), v.auth.as_ref()], &PM_AMM);
    vault_unwind_with(env, v, c, sides, lp)
}

fn vault_settle(env: &mut Env, v: &V) -> Result<(), String> {
    let payer = Keypair::new();
    env.svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let ix = ix_of(
        shield::accounts::VaultSettle {
            submitter: apk(&payer.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&v.vault),
            vault_authority: apk(&v.auth),
            vault_usdc: apk(&v.usdc),
        },
        shield::instruction::VaultSettle {},
    );
    send(&mut env.svm, &[ix], &payer, &[])
}

fn vault_state(env: &Env, v: &V) -> shield::state::Vault {
    let a = env.svm.get_account(&v.vault).unwrap();
    anchor_lang::AccountDeserialize::try_deserialize(&mut a.data.as_slice()).unwrap()
}

fn depositor(env: &mut Env, usdc: u64) -> (Keypair, Pubkey) {
    let kp = Keypair::new();
    env.svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
    let mint = env.mint;
    let acct = set_token_account(&mut env.svm, &mint, &kp.pubkey(), usdc);
    (kp, acct)
}

#[test]
fn vault_create_rejects_non_keeper_and_bad_times() {
    let mut env = setup();
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 10_000_000_000).unwrap();
    expect_err(vault_create_as(&mut env, &stranger, 1, CLOSE, SETTLE).map(|_| ()), "NotKeeper");
    let k = env.keeper.insecure_clone();
    expect_err(vault_create_as(&mut env, &k, 1, T0, SETTLE).map(|_| ()), "BadVaultTimes");
    expect_err(vault_create_as(&mut env, &k, 1, CLOSE, CLOSE).map(|_| ()), "BadVaultTimes");
}

#[test]
fn vault_shares_are_issued_and_returned_at_par_before_any_deploy() {
    let mut env = setup();
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 100 * USDC);
    vault_deposit(&mut env, &v, &alice, a_usdc, 60 * USDC).unwrap();
    vault_deposit(&mut env, &v, &alice, a_usdc, 10 * USDC).unwrap();
    assert_eq!(balance(&env, &v.usdc), 70 * USDC);
    assert_eq!(vault_state(&env, &v).total_shares, 70 * USDC);
    vault_withdraw(&mut env, &v, &alice, a_usdc).unwrap();
    assert_eq!(balance(&env, &a_usdc), 100 * USDC);
    assert_eq!(balance(&env, &v.usdc), 0);
    assert_eq!(vault_state(&env, &v).total_shares, 0);
    assert!(env.svm.get_account(&vpos(&v, &alice.pubkey())).map_or(true, |a| a.data.is_empty()), "position is closed");
}

#[test]
fn vault_deposit_rejects_zero_and_after_close() {
    let mut env = setup();
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 100 * USDC);
    expect_err(vault_deposit(&mut env, &v, &alice, a_usdc, 0), "ZeroAmount");
    set_time(&mut env.svm, CLOSE);
    expect_err(vault_deposit(&mut env, &v, &alice, a_usdc, USDC), "DepositsClosed");
}

#[test]
fn vault_withdraw_cannot_take_another_depositors_position() {
    let mut env = setup();
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 100 * USDC);
    let (mallory, m_usdc) = depositor(&mut env, 0);
    vault_deposit(&mut env, &v, &alice, a_usdc, 60 * USDC).unwrap();
    // Mallory signs, but points at Alice's position.
    let ix = ix_of(
        shield::accounts::VaultWithdraw {
            owner: apk(&mallory.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&v.vault),
            vault_authority: apk(&v.auth),
            vault_usdc: apk(&v.usdc),
            owner_usdc: apk(&m_usdc),
            position: apk(&vpos(&v, &alice.pubkey())),
            token_program: apk(&TOKEN_PROGRAM),
        },
        shield::instruction::VaultWithdraw {},
    );
    assert!(send(&mut env.svm, &[ix], &mallory, &[]).is_err());
    assert_eq!(balance(&env, &v.usdc), 60 * USDC);
}

#[test]
fn vault_deploy_rejects_before_close_non_keeper_and_a_market_that_outlives_the_series() {
    let mut env = setup();
    let c = create_seeded(&mut env, 50 * USDC);
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 100 * USDC);
    vault_deposit(&mut env, &v, &alice, a_usdc, 100 * USDC).unwrap();
    let k = env.keeper.insecure_clone();
    expect_err(vault_deploy(&mut env, &v, &c, &k, 10 * USDC), "DepositsOpen");
    set_time(&mut env.svm, CLOSE);
    expect_err(vault_deploy(&mut env, &v, &c, &alice, 10 * USDC), "NotKeeper");
    expect_err(vault_deploy(&mut env, &v, &c, &k, 0), "ZeroAmount");
    expect_err(vault_deploy(&mut env, &v, &c, &k, 101 * USDC), "InsufficientIdle");

    // A second series that settles before this market expires may not fund it.
    let (vault2, auth2) = vault_keys(2);
    let ix = ix_of(
        shield::accounts::VaultCreate {
            keeper: apk(&k.pubkey()),
            config: apk(&config_pda()),
            vault: apk(&vault2),
            vault_authority: apk(&auth2),
            vault_usdc: apk(&vault_usdc_pda(&vault2)),
            collateral_mint: apk(&env.mint),
            token_program: apk(&TOKEN_PROGRAM),
            system_program: anchor_lang::system_program::ID,
        },
        shield::instruction::VaultCreate { vault_id: 2, deposits_close_ts: CLOSE + 10, settle_ts: EXPIRY - 1, rent_lamports: 50_000_000 },
    );
    send(&mut env.svm, &[ix], &k, &[]).unwrap();
    let mint = env.mint;
    let usdc2 = vault_usdc_pda(&vault2);
    put_token(&mut env.svm, usdc2, &mint, &auth2, 10 * USDC);
    let v2 = V { vault: vault2, auth: auth2, usdc: usdc2 };
    set_time(&mut env.svm, CLOSE + 10);
    expect_err(vault_deploy(&mut env, &v2, &c, &k, USDC), "MarketOutlivesVault");
}

#[test]
fn vault_cycle_untouched_market_returns_capital_pro_rata() {
    let mut env = setup();
    let c = create_seeded(&mut env, 50 * USDC);
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 60 * USDC);
    let (bob, b_usdc) = depositor(&mut env, 40 * USDC);
    vault_deposit(&mut env, &v, &alice, a_usdc, 60 * USDC).unwrap();
    vault_deposit(&mut env, &v, &bob, b_usdc, 40 * USDC).unwrap();

    set_time(&mut env.svm, CLOSE);
    let k = env.keeper.insecure_clone();
    vault_deploy(&mut env, &v, &c, &k, 100 * USDC).unwrap();
    assert_eq!(balance(&env, &v.usdc), 0);
    let s = vault_state(&env, &v);
    assert_eq!((s.total_deployed, s.open_allocations), (100 * USDC, 1));

    // Capital is at risk: no exit, no settlement, no unwind until the market resolves.
    expect_err(vault_withdraw(&mut env, &v, &alice, a_usdc), "VaultInPlay");
    expect_err(vault_unwind(&mut env, &v, &c), "NotResolved");
    expect_err(vault_settle(&mut env, &v), "VaultNotReady");

    // A trader buys cover from the pool the vault is underwriting.
    let t = wallet(&mut env, &c, 10 * USDC);
    buy(&mut env, &c, &t, 0, USDC);
    assert!(balance(&env, &t.yes) > 0);

    set_time(&mut env.svm, EXPIRY + GRACE + 1);
    resolve(&mut env, &c).unwrap();
    assert_eq!(barrier_state(&env, &c.barrier).status, status::RESOLVED_NO);

    // The LP position cannot be swapped for another account to skip the residual claim.
    let sides = vault_sides(&mut env, &v, &c);
    expect_err(vault_unwind_with(&mut env, &v, &c, sides, Pubkey::new_unique()), "ConstraintSeeds");

    expect_err(vault_settle(&mut env, &v), "VaultNotReady");
    vault_unwind(&mut env, &v, &c).unwrap();
    expect_err(vault_unwind(&mut env, &v, &c), "allocation");
    let back = balance(&env, &v.usdc);
    println!("untouched: deployed 100.000000, returned {}", back as f64 / 1e6);
    assert!(back > 90 * USDC, "an untouched pool returns the underwriting capital, got {back}");

    set_time(&mut env.svm, SETTLE);
    vault_settle(&mut env, &v).unwrap();
    expect_err(vault_settle(&mut env, &v), "VaultSettled");
    let s = vault_state(&env, &v);
    assert_eq!((s.final_assets, s.final_shares, s.open_allocations), (back, 100 * USDC, 0));

    vault_withdraw(&mut env, &v, &alice, a_usdc).unwrap();
    vault_withdraw(&mut env, &v, &bob, b_usdc).unwrap();
    let (a, b) = (balance(&env, &a_usdc), balance(&env, &b_usdc));
    assert_eq!(a, (60 * USDC as u128 * back as u128 / (100 * USDC) as u128) as u64);
    assert_eq!(b, (40 * USDC as u128 * back as u128 / (100 * USDC) as u128) as u64);
    assert!(a + b <= back && back - (a + b) <= 1);
}

#[test]
fn vault_cycle_touched_market_pays_the_cover_out_of_the_vault() {
    let mut env = setup();
    let c = create_seeded(&mut env, 50 * USDC);
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 100 * USDC);
    vault_deposit(&mut env, &v, &alice, a_usdc, 100 * USDC).unwrap();
    set_time(&mut env.svm, CLOSE);
    let k = env.keeper.insecure_clone();
    vault_deploy(&mut env, &v, &c, &k, 100 * USDC).unwrap();
    let t = wallet(&mut env, &c, 10 * USDC);
    buy(&mut env, &c, &t, 0, USDC);

    set_time(&mut env.svm, CLOSE + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, CLOSE + 50, true).unwrap();
    set_time(&mut env.svm, EXPIRY + 1);
    resolve(&mut env, &c).unwrap();
    assert_eq!(barrier_state(&env, &c.barrier).status, status::RESOLVED_YES);
    vault_unwind(&mut env, &v, &c).unwrap();
    let back = balance(&env, &v.usdc);
    println!("touched: deployed 100.000000, returned {}", back as f64 / 1e6);
    assert!(back < 100 * USDC, "a touch costs the underwriters");

    // Settlement waits for the series' settle time even when every pool is home.
    expect_err(vault_settle(&mut env, &v), "VaultNotReady");
    set_time(&mut env.svm, SETTLE);
    vault_settle(&mut env, &v).unwrap();
    vault_withdraw(&mut env, &v, &alice, a_usdc).unwrap();
    assert_eq!(balance(&env, &a_usdc), back);
}

// ---------------------------------------------------------------- margin accounts and auto-claim

fn margin_keys(owner: &Pubkey) -> (Pubkey, Pubkey) {
    (pda(&[b"margin", owner.as_ref()], &program_id()), pda(&[b"margin_usdc", owner.as_ref()], &program_id()))
}

fn open_margin(env: &mut Env, owner: &Keypair) -> Result<(), String> {
    let (margin, margin_usdc) = margin_keys(&owner.pubkey());
    let ix = ix_of(
        shield::accounts::OpenMargin {
            owner: apk(&owner.pubkey()),
            config: apk(&config_pda()),
            authority: apk(&authority_pda()),
            margin: apk(&margin),
            margin_usdc: apk(&margin_usdc),
            collateral_mint: apk(&env.mint),
            token_program: apk(&TOKEN_PROGRAM),
            system_program: anchor_lang::system_program::ID,
        },
        shield::instruction::OpenMargin {},
    );
    send(&mut env.svm, &[ix], owner, &[])
}

fn margin_withdraw(env: &mut Env, signer: &Keypair, account_owner: &Pubkey, to: Pubkey, amount: u64) -> Result<(), String> {
    let (margin, margin_usdc) = margin_keys(account_owner);
    let ix = ix_of(
        shield::accounts::MarginWithdraw {
            owner: apk(&signer.pubkey()),
            config: apk(&config_pda()),
            authority: apk(&authority_pda()),
            margin: apk(&margin),
            margin_usdc: apk(&margin_usdc),
            owner_usdc: apk(&to),
            token_program: apk(&TOKEN_PROGRAM),
        },
        shield::instruction::MarginWithdraw { amount },
    );
    send(&mut env.svm, &[ix], signer, &[])
}

fn approve(env: &mut Env, w: &Wallet, amount: u64) {
    let mut data = vec![4u8];
    data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction {
        program_id: TOKEN_PROGRAM,
        accounts: vec![am(w.yes, false, true), am(authority_pda(), false, false), am(w.kp.pubkey(), true, false)],
        data,
    };
    send(&mut env.svm, &[ix], &w.kp, &[]).expect("approve");
}

struct Escrow {
    yes: Pubkey,
    no: Pubkey,
}

fn escrow(env: &mut Env, c: &Created) -> Escrow {
    let a = authority_pda();
    let yes = set_token_account(&mut env.svm, &pda(&[b"yes_mint", c.pm_market.as_ref()], &PM_AMM), &a, 0);
    let no = set_token_account(&mut env.svm, &pda(&[b"no_mint", c.pm_market.as_ref()], &PM_AMM), &a, 0);
    Escrow { yes, no }
}

/// `to` is the wallet whose margin account is named as the destination.
fn auto_claim_to(env: &mut Env, c: &Created, e: &Escrow, owner: &Wallet, shield_id: u64, funder: &Wallet, to: &Pubkey) -> Result<(), String> {
    let shield_pda = pda(&[b"shield", c.barrier.as_ref(), owner.kp.pubkey().as_ref(), &shield_id.to_le_bytes()], &program_id());
    let (margin, margin_usdc) = margin_keys(to);
    let ix = ix_of(
        shield::accounts::AutoClaim {
            payer: apk(&funder.kp.pubkey()),
            config: apk(&config_pda()),
            authority: apk(&authority_pda()),
            barrier_market: apk(&c.barrier),
            shield: apk(&shield_pda),
            pm_market: apk(&c.pm_market),
            collateral_mint: apk(&env.mint),
            yes_mint: apk(&pda(&[b"yes_mint", c.pm_market.as_ref()], &PM_AMM)),
            no_mint: apk(&pda(&[b"no_mint", c.pm_market.as_ref()], &PM_AMM)),
            pm_vault: apk(&pda(&[b"vault", c.pm_market.as_ref()], &PM_AMM)),
            owner_yes: apk(&owner.yes),
            escrow_yes: apk(&e.yes),
            escrow_no: apk(&e.no),
            authority_usdc: apk(&ata(&authority_pda(), &env.mint)),
            funder_no: apk(&funder.no),
            margin: apk(&margin),
            margin_usdc: apk(&margin_usdc),
            token_program: apk(&TOKEN_PROGRAM),
            pm_amm_program: apk(&PM_AMM),
        },
        shield::instruction::AutoClaim {},
    );
    send(&mut env.svm, &[cu_limit(1_400_000), ix], &funder.kp, &[])
}

fn auto_claim(env: &mut Env, c: &Created, e: &Escrow, owner: &Wallet, funder: &Wallet) -> Result<(), String> {
    let to = owner.kp.pubkey();
    auto_claim_to(env, c, e, owner, 1, funder, &to)
}

const COVER: u64 = 2 * USDC;

/// A seeded market, a trader holding a recorded shield of COVER with a margin account, and a funder holding NO.
fn shielded(env: &mut Env, delegate: bool) -> (Created, Escrow, Wallet, Wallet) {
    let c = create_seeded(env, 50 * USDC);
    let e = escrow(env, &c);
    let t = wallet(env, &c, 10 * USDC);
    buy(env, &c, &t, 0, USDC);
    assert!(balance(env, &t.yes) >= COVER, "trader holds {} YES", balance(env, &t.yes));
    record(env, &c, &t.kp, t.yes, 1, COVER).unwrap();
    open_margin(env, &t.kp).unwrap();
    if delegate {
        approve(env, &t, COVER);
    }
    let f = wallet(env, &c, 10 * USDC);
    buy(env, &c, &f, 1, 5 * USDC);
    assert!(balance(env, &f.no) >= COVER);
    (c, e, t, f)
}

fn margin_state(env: &Env, owner: &Pubkey) -> shield::state::MarginAccount {
    let a = env.svm.get_account(&margin_keys(owner).0).unwrap();
    anchor_lang::AccountDeserialize::try_deserialize(&mut a.data.as_slice()).unwrap()
}

#[test]
fn auto_claim_pays_the_cover_into_the_owners_margin_at_the_touch_and_only_once() {
    let mut env = setup();
    let (c, e, t, f) = shielded(&mut env, true);
    let yes_before = balance(&env, &t.yes);
    let fees_before = balance(&env, &ata(&authority_pda(), &env.mint));
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();

    // Still before expiry: the cover lands as collateral in the trader's margin account.
    auto_claim(&mut env, &c, &e, &t, &f).unwrap();
    let (_, margin_usdc) = margin_keys(&t.kp.pubkey());
    assert_eq!(balance(&env, &margin_usdc), COVER);
    assert_eq!(balance(&env, &t.yes), yes_before - COVER);
    assert_eq!(balance(&env, &ata(&authority_pda(), &env.mint)), fees_before, "protocol fees are untouched");
    assert_eq!(margin_state(&env, &t.kp.pubkey()).restored_total, COVER);
    let sh = shield_state(&env, &c, &t.kp, 1);
    assert!(sh.claimed);
    assert_eq!(sh.venue & shield::state::PAID_AS_MARGIN, shield::state::PAID_AS_MARGIN, "the shield records that it was paid as margin");

    approve(&mut env, &t, COVER);
    expect_err(auto_claim(&mut env, &c, &e, &t, &f), "AlreadyClaimed");
}

#[test]
fn auto_claim_rejects_an_open_market() {
    let mut env = setup();
    let (c, e, t, f) = shielded(&mut env, true);
    expect_err(auto_claim(&mut env, &c, &e, &t, &f), "NotTouched");
}

#[test]
fn auto_claim_needs_the_owners_delegation_for_the_full_cover() {
    let mut env = setup();
    let (c, e, t, f) = shielded(&mut env, false);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    expect_err(auto_claim(&mut env, &c, &e, &t, &f), "NotDelegated");
    approve(&mut env, &t, COVER - 1);
    expect_err(auto_claim(&mut env, &c, &e, &t, &f), "NotDelegated");
    assert_eq!(balance(&env, &margin_keys(&t.kp.pubkey()).1), 0);
}

#[test]
fn auto_claim_cannot_be_pointed_at_another_margin_account() {
    let mut env = setup();
    let (c, e, t, f) = shielded(&mut env, true);
    open_margin(&mut env, &f.kp).unwrap();
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    let thief = f.kp.pubkey();
    expect_err(auto_claim_to(&mut env, &c, &e, &t, 1, &f, &thief), "ConstraintSeeds");
    assert_eq!(balance(&env, &margin_keys(&thief).1), 0);
}

#[test]
fn auto_claim_after_a_yes_resolution_needs_no_no_tokens() {
    let mut env = setup();
    let (c, e, t, _f) = shielded(&mut env, true);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    set_time(&mut env.svm, EXPIRY + 1);
    resolve(&mut env, &c).unwrap();
    let stranger = wallet(&mut env, &c, 0);
    assert_eq!(balance(&env, &stranger.no), 0);
    auto_claim(&mut env, &c, &e, &t, &stranger).unwrap();
    assert_eq!(balance(&env, &margin_keys(&t.kp.pubkey()).1), COVER);
}

#[test]
fn margin_withdraw_is_for_the_owner_only() {
    let mut env = setup();
    let (c, e, t, f) = shielded(&mut env, true);
    set_time(&mut env.svm, T0 + 100);
    touch_with(&mut env, &c.barrier, SOL_FEED, 130 * E8, -8, T0 + 50, true).unwrap();
    auto_claim(&mut env, &c, &e, &t, &f).unwrap();

    // A stranger signing for the trader's margin account, paying to their own wallet.
    let owner = t.kp.pubkey();
    assert!(margin_withdraw(&mut env, &f.kp, &owner, f.usdc, COVER).is_err());
    expect_err(margin_withdraw(&mut env, &t.kp, &owner, t.usdc, 0), "ZeroAmount");
    assert!(margin_withdraw(&mut env, &t.kp, &owner, t.usdc, COVER + 1).is_err());
    let before = balance(&env, &t.usdc);
    margin_withdraw(&mut env, &t.kp, &owner, t.usdc, COVER).unwrap();
    assert_eq!(balance(&env, &t.usdc), before + COVER);
    assert_eq!(balance(&env, &margin_keys(&owner).1), 0);
}

#[test]
fn record_shield_accepts_the_ticket_venue_and_rejects_unknown_ones() {
    let mut env = setup();
    let c = create_default(&mut env);
    let owner = funded_owner(&mut env);
    let yes = set_token_account(&mut env.svm, &yes_mint_of(&c), &owner.pubkey(), 20_000_000);
    record_from(&mut env, &c, &owner, yes, 1, 1_000_000, 2).unwrap();
    assert_eq!(shield_state(&env, &c, &owner, 1).venue, 2);
    expect_err(record_from(&mut env, &c, &owner, yes, 2, 1_000_000, 3), "InvalidVenue");
    // The top bit is the program's own mark and cannot be set by a buyer.
    expect_err(record_from(&mut env, &c, &owner, yes, 3, 1_000_000, 0x80), "InvalidVenue");
}

#[test]
fn vault_settle_and_unwind_reject_a_substitute_collateral_account() {
    let mut env = setup();
    let c = create_seeded(&mut env, 50 * USDC);
    let v = vault_create(&mut env, SETTLE);
    let (alice, a_usdc) = depositor(&mut env, 100 * USDC);
    vault_deposit(&mut env, &v, &alice, a_usdc, 100 * USDC).unwrap();
    set_time(&mut env.svm, CLOSE);
    let k = env.keeper.insecure_clone();
    vault_deploy(&mut env, &v, &c, &k, 100 * USDC).unwrap();
    set_time(&mut env.svm, EXPIRY + GRACE + 1);
    resolve(&mut env, &c).unwrap();

    // An empty token account that the vault's signer also owns must not stand in for the series' collateral:
    // unwinding into it would strand the capital, settling against it would fix the payout at zero.
    let mint = env.mint;
    let empty = set_token_account(&mut env.svm, &mint, &v.auth, 0);
    let fake = V { vault: v.vault, auth: v.auth, usdc: empty };
    expect_err(vault_unwind(&mut env, &fake, &c), "ConstraintSeeds");
    vault_unwind(&mut env, &v, &c).unwrap();
    set_time(&mut env.svm, SETTLE);
    expect_err(vault_settle(&mut env, &fake), "ConstraintSeeds");
    vault_settle(&mut env, &v).unwrap();
    assert!(vault_state(&env, &v).final_assets > 90 * USDC);
}
