// Server-only helpers for Next.js route handlers. All RPC traffic goes through here so
// the Helius key never reaches the browser; the browser only signs.
import "server-only";
import { createRequire } from "module";
import { createHash } from "crypto";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createApproveInstruction, createAssociatedTokenAccountIdempotentInstruction, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ASSETS, PYTH_FEED_ID, authorityPda, configPda, lpEstimate, marginPda, marginUsdcPda, redeemValue, seriesPhase, shieldPda, vaultAuthorityPda,
  vaultUsdcPda, vaultPda, vaultPositionPda } from "@shield/sdk";
import idl from "@shield/sdk/idl/shield.json";

const require = createRequire(import.meta.url);
const { AnchorProvider, BN, Program, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

let cached: ReturnType<typeof make> | null = null;
function make() {
  const conn = new Connection(need("DEVNET_RPC_URL"), "confirmed");
  // Builders only: a throwaway wallet, never used to sign.
  const provider = new AnchorProvider(conn, new Wallet(Keypair.generate()), { commitment: "confirmed" });
  const program = new Program(idl as any, provider);
  const programId = new PublicKey(need("SHIELD_PROGRAM_ID"));
  const mint = new PublicKey(need("COLLATERAL_MINT"));
  const pm = PmAmmClient.fromProvider(provider, new PublicKey(need("PM_AMM_PROGRAM_ID")), mint);
  return { conn, program, programId, mint, pm, authority: authorityPda(programId) };
}
export const chain = () => (cached ??= make());

export const keeperUrl = () => need("KEEPER_URL").replace(/\/$/, "");

export async function keeper(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const r = await fetch(keeperUrl() + path, { cache: "no-store", ...init });
  return { status: r.status, body: await r.json().catch(() => ({ error: `keeper returned ${r.status}` })) };
}

async function toUnsigned(feePayer: PublicKey, ixs: TransactionInstruction[], units: number): Promise<string> {
  const { conn } = chain();
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  tx.feePayer = feePayer;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
}

/**
 * swap (USDC -> YES) + record_shield in one transaction (SPIKES S4). Records cover = minOutput, which the swap guarantees.
 * With `toMargin` the same transaction delegates the payout to the owner's margin account. `venue` and `ref` tie the
 * shield to an order placed on an integrating venue.
 */
export async function buildBuy(
  owner: PublicKey,
  q: { pmMarket: string; barrierMarket: string; amountIn: number; minOutput: number },
  opts: { toMargin?: boolean; venue?: number; ref?: string } = {},
) {
  const { program, pm, authority } = chain();
  const market = new PublicKey(q.pmMarket);
  const barrier = new PublicKey(q.barrierMarket);
  const yesMint: PublicKey = pm.yesMint(market);
  const noMint: PublicKey = pm.noMint(market);
  const yesAta = getAssociatedTokenAddressSync(yesMint, owner);
  const shieldId = BigInt(Date.now());
  const shield = shieldPda(chain().programId, barrier, owner, shieldId);
  const swap = await pm.ix.swap({ signer: owner, market, direction: "usdcToYes", amountIn: q.amountIn, minOutput: q.minOutput, creatorAuthority: authority });
  const record = await program.methods
    .recordShield(new BN(shieldId.toString()), new BN(q.minOutput), new BN(q.amountIn), opts.venue ?? 0, opts.ref ? Array.from(createHash("sha256").update(opts.ref).digest()) : Array(32).fill(0))
    .accounts({ owner, barrierMarket: barrier, shield, ownerYes: yesAta })
    .instruction();
  const tx = await toUnsigned(
    owner,
    [
      createAssociatedTokenAccountIdempotentInstruction(owner, yesAta, owner, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(noMint, owner), owner, noMint),
      swap,
      record,
      ...(opts.toMargin ? await toMarginIxs(owner, yesAta, q.minOutput) : []),
    ],
    1_400_000,
  );
  return { tx, shield: shield.toBase58() };
}

/** Any swap on a Shield market: buy YES or NO with USDC, or sell them back. Amounts are raw units from a keeper quote. */
export async function buildSwap(owner: PublicKey, q: { pmMarket: string; direction: string; amountIn: number; minOutput: number }) {
  const { pm, authority, mint } = chain();
  const market = new PublicKey(q.pmMarket);
  const atas = [mint, pm.yesMint(market) as PublicKey, pm.noMint(market) as PublicKey].map((m) => createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(m, owner), owner, m));
  const swap = await pm.ix.swap({ signer: owner, market, direction: q.direction, amountIn: q.amountIn, minOutput: q.minOutput, creatorAuthority: authority });
  return toUnsigned(owner, [...atas, swap], 1_400_000);
}

/** claim_winnings + mark_claimed. */
export async function buildClaim(owner: PublicKey, shield: PublicKey) {
  const { program, pm } = chain();
  const s = await program.account.shield.fetch(shield);
  if (!s.owner.equals(owner)) throw new Error("not your shield");
  const b = await program.account.barrierMarket.fetch(s.barrierMarket);
  const market: PublicKey = b.pmMarket;
  const usdcAta = getAssociatedTokenAddressSync(chain().mint, owner);
  const claim = await pm.ix.claimWinnings({ signer: owner, market });
  const mark = await program.methods.markClaimed().accounts({ owner, barrierMarket: s.barrierMarket, shield }).instruction();
  return toUnsigned(owner, [createAssociatedTokenAccountIdempotentInstruction(owner, usdcAta, owner, chain().mint), claim, mark], 400_000);
}

export async function balances(owner: PublicKey) {
  const { conn, mint } = chain();
  const [sol, usdc] = await Promise.all([
    conn.getBalance(owner),
    conn
      .getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))
      .then((b) => Number(b.value.amount) / 1e6)
      .catch(() => 0),
  ]);
  return { sol: sol / 1e9, usdc };
}

/** claim_winnings for outcome tokens held outside a shield (a NO position, or YES bought on the Markets page). */
export async function buildClaimMarket(owner: PublicKey, pmMarket: PublicKey) {
  const { pm, mint } = chain();
  const claim = await pm.ix.claimWinnings({ signer: owner, market: pmMarket });
  return toUnsigned(owner, [createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(mint, owner), owner, mint), claim], 400_000);
}

/** YES and NO balances the owner holds in every Shield market, minus YES that belongs to a shield. */
export async function holdingsOf(owner: PublicKey) {
  const { conn, program, pm } = chain();
  const markets: any[] = (await keeper("/markets")).body.markets ?? [];
  const atas = markets.flatMap((m) => {
    const k = new PublicKey(m.pmMarket);
    return [getAssociatedTokenAddressSync(pm.yesMint(k), owner), getAssociatedTokenAddressSync(pm.noMint(k), owner)];
  });
  const infos: any[] = [];
  for (let i = 0; i < atas.length; i += 100) infos.push(...(await conn.getMultipleAccountsInfo(atas.slice(i, i + 100))));
  // SPL token account: the amount is a u64 at offset 64.
  const amount = (i: number) => (infos[i] ? Number(infos[i].data.readBigUInt64LE(64)) / 1e6 : 0);
  const shields = await program.account.shield.all([{ memcmp: { offset: 8, bytes: owner.toBase58() } }]);
  const shielded = new Set(shields.map((r: any) => r.account.barrierMarket.toBase58()));
  return markets
    .map((m, i) => ({
      market: m.address,
      pmMarket: m.pmMarket,
      asset: m.asset ?? "SOL",
      direction: m.direction,
      strike: m.strike,
      expiryTs: m.expiryTs,
      status: m.status,
      poolPrice: m.poolPrice,
      yes: shielded.has(m.address) ? 0 : amount(2 * i),
      no: amount(2 * i + 1),
    }))
    .filter((h) => h.yes > 0.000001 || h.no > 0.000001);
}

const STATUS = ["Open", "Touched", "ResolvedYes", "ResolvedNo"] as const;

/** The owner's shields joined with market state and their current YES holding. */
export async function shieldsOf(owner: PublicKey) {
  const { conn, program, pm } = chain();
  const rows = await program.account.shield.all([{ memcmp: { offset: 8, bytes: owner.toBase58() } }]);
  const barrierKeys: PublicKey[] = [...new Set(rows.map((r: any) => r.account.barrierMarket.toBase58()))].map((k) => new PublicKey(k as string));
  const barriers = await program.account.barrierMarket.fetchMultiple(barrierKeys);
  const byKey = new Map(barrierKeys.map((k, i) => [k.toBase58(), barriers[i]]));
  const markets = (await keeper("/markets").catch(() => ({ body: { markets: [] } }))).body.markets ?? [];
  const pool = new Map(markets.map((m: any) => [m.address, m]));
  const out = await Promise.all(
    rows.map(async ({ publicKey, account: s }: any) => {
      const b: any = byKey.get(s.barrierMarket.toBase58());
      const pmMarket: PublicKey = b.pmMarket;
      const held = await getAccount(conn, getAssociatedTokenAddressSync(pm.yesMint(pmMarket), owner)).catch(() => null);
      const yes = held ? Number(held.amount) / 1e6 : 0;
      const status = STATUS[b.status as number];
      const touchedTs = Number(b.touchPublishTime);
      const k: any = pool.get(s.barrierMarket.toBase58());
      return {
        shield: publicKey.toBase58(),
        barrierMarket: s.barrierMarket.toBase58(),
        pmMarket: pmMarket.toBase58(),
        asset: ASSETS.find((a) => PYTH_FEED_ID[a] === Buffer.from(b.feedId).toString("hex")) ?? "SOL",
        direction: b.direction === 0 ? "below" : "above",
        strike: Number(b.strikeE8) / 1e8,
        expiryTs: Number(b.expiryTs),
        status,
        touchPrice: touchedTs > 0 ? Number(b.touchPriceE8) / 1e8 : null,
        touchTime: touchedTs > 0 ? touchedTs : null,
        cover: Number(s.cover) / 1e6,
        premium: Number(s.premiumPaid) / 1e6,
        createdTs: Number(s.createdTs),
        claimed: s.claimed,
        /** The payout is delegated: it lands in the margin account at the touch. */
        toMargin: !s.claimed && !!held?.delegate?.equals(chain().authority) && held.delegatedAmount >= BigInt(s.cover.toString()),
        paidToMargin: s.claimed && (s.venue & PAID_AS_MARGIN) !== 0,
        venue: s.venue & ~PAID_AS_MARGIN,
        ref: Buffer.from(s.positionRef).toString("hex"),
        yes,
        poolPrice: k?.poolPrice ?? null,
      };
    }),
  );
  return out.sort((a, b) => b.createdTs - a.createdTs);
}

export async function sendSigned(b64: string) {
  const { conn } = chain();
  const raw = Buffer.from(b64, "base64");
  const sig = await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed" });
  const tx = Transaction.from(raw);
  const res = await conn.confirmTransaction({ signature: sig, blockhash: tx.recentBlockhash!, lastValidBlockHeight: tx.lastValidBlockHeight ?? (await conn.getBlockHeight()) + 150 }, "confirmed");
  if (res.value.err) throw new Error(`transaction failed: ${JSON.stringify(res.value.err)}`);
  return sig;
}

/** Sends a signed versioned transaction (the Pyth receiver builds those) and waits for it to confirm. */
export async function sendSignedVersioned(b64: string) {
  const { conn } = chain();
  const latest = await conn.getLatestBlockhash("confirmed");
  const sig = await conn.sendRawTransaction(Buffer.from(b64, "base64"), { skipPreflight: false, preflightCommitment: "confirmed" });
  const res = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
  if (res.value.err) throw new Error(`transaction failed: ${JSON.stringify(res.value.err)}`);
  return sig;
}

// ---------- open liquidity (Earn) ----------

const { i80f48ToNumber } = require("@pm-amm/sdk/math");

/** Every pool that takes deposits, with the owner's liquidity position in each. */
export async function poolsFor(owner: PublicKey | null) {
  const { pm } = chain();
  const body = (await keeper("/markets")).body;
  const markets: any[] = body.markets ?? [];
  const now = Date.now() / 1000;
  const mine = new Map<string, any>();
  if (owner) {
    const rows: any[] = await (pm.program.account as any).lpPosition.all([{ memcmp: { offset: 8, bytes: owner.toBase58() } }]);
    for (const r of rows) mine.set(r.account.market.toBase58(), r.account);
  }
  const out = [];
  for (const m of markets) {
    const lp = mine.get(m.pmMarket);
    const open = m.status === "Open" && m.tradable !== false && m.expiryTs - now > LP_MIN_LEFT_SECS;
    if (!open && !lp) continue;
    let position = null;
    if (lp) {
      const mk: any = await pm.fetchMarket(new PublicKey(m.pmMarket));
      const live = m.reserveYes != null;
      // Resolved markets no longer report reserves: fall back to the stored ones.
      const reserveYes = live ? m.reserveYes * 1e6 : i80f48ToNumber(mk.reserveYes);
      const reserveNo = live ? m.reserveNo * 1e6 : i80f48ToNumber(mk.reserveNo);
      const price = m.status === "Touched" || m.status === "ResolvedYes" ? 1 : m.status === "ResolvedNo" ? 0 : (m.poolPrice ?? NaN);
      const e = lpEstimate({
        shares: BigInt(lp.shares.toString()),
        totalShares: BigInt(mk.totalLpShares.toString()),
        reserveYes,
        reserveNo,
        excessYes: Number(lp.excessYes),
        excessNo: Number(lp.excessNo),
        price,
        cumYesPerShare: BigInt(mk.cumYesPerShare.toString()),
        cumNoPerShare: BigInt(mk.cumNoPerShare.toString()),
        yesCheckpoint: BigInt(lp.yesPerShareCheckpoint.toString()),
        noCheckpoint: BigInt(lp.noPerShareCheckpoint.toString()),
      });
      // A position in a closed pool with nothing left to collect is finished.
      if (!open && e.value < 0.005e6 && m.status.startsWith("Resolved")) continue;
      position = { deposited: Number(lp.collateralDeposited) / 1e6, share: e.share, yes: e.yes / 1e6, no: e.no / 1e6, value: e.value / 1e6, ifTouch: e.ifTouch / 1e6, ifNoTouch: e.ifNoTouch / 1e6 };
    }
    out.push({
      market: m.address,
      pmMarket: m.pmMarket,
      asset: m.asset ?? "SOL",
      direction: m.direction,
      strike: m.strike,
      expiryTs: m.expiryTs,
      status: m.status,
      open,
      poolPrice: m.poolPrice,
      fairPrice: m.fairPrice,
      depth: m.reserveYes != null && m.poolPrice != null ? m.reserveYes * m.poolPrice + m.reserveNo * (1 - m.poolPrice) : null,
      reserveYes: m.reserveYes,
      reserveNo: m.reserveNo,
      shieldCount: m.shieldCount,
      totalCover: m.totalCover,
      position,
    });
  }
  return { spot: body.spot, spots: body.spots ?? { SOL: body.spot }, pools: out };
}

/** Deposits stop this close to expiry: the pool has little left to underwrite. */
const LP_MIN_LEFT_SECS = 3600;

/** Add USDC liquidity to a live pool. */
export async function buildLpDeposit(owner: PublicKey, pmMarket: PublicKey, usdc: number) {
  const { pm, mint } = chain();
  const amount = Math.floor(usdc * 1e6);
  if (!(amount >= 1e6)) throw new Error("the smallest deposit is 1 USDC");
  const mk: any = await pm.fetchMarket(pmMarket);
  if (!mk || mk.resolved) throw new Error("this pool is closed");
  if (Number(mk.endTs) - Date.now() / 1000 < LP_MIN_LEFT_SECS) throw new Error("this pool is too close to expiry for new deposits");
  const atas = [mint, pm.yesMint(pmMarket) as PublicKey, pm.noMint(pmMarket) as PublicKey].map((m) => createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(m, owner), owner, m));
  return toUnsigned(owner, [...atas, await pm.ix.depositLiquidity({ signer: owner, market: pmMarket, amount })], 1_400_000);
}

/**
 * Take a liquidity position out. Before resolution: residuals plus every share, which arrive as YES and NO.
 * After resolution: residuals and the winning side's payout.
 */
export async function buildLpWithdraw(owner: PublicKey, pmMarket: PublicKey) {
  const { pm, mint } = chain();
  const [mk, lp]: any[] = await Promise.all([pm.fetchMarket(pmMarket), pm.fetchLpPosition(pmMarket, owner)]);
  if (!lp) throw new Error("no liquidity position in this pool");
  const atas = [mint, pm.yesMint(pmMarket) as PublicKey, pm.noMint(pmMarket) as PublicKey].map((m) => createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(m, owner), owner, m));
  const ixs = [...atas, await pm.ix.claimLpResiduals({ signer: owner, market: pmMarket })];
  if (mk.resolved) ixs.push(await pm.ix.claimWinnings({ signer: owner, market: pmMarket }));
  else if (BigInt(lp.shares.toString()) > 0n) ixs.push(await pm.ix.withdrawLiquidity({ signer: owner, market: pmMarket, sharesToBurn: lp.shares }));
  return toUnsigned(owner, ixs, 1_000_000);
}

/** After a withdrawal: turn matched YES and NO back into USDC, 1 USDC a pair. Null when there is no pair. */
export async function buildLpRedeem(owner: PublicKey, pmMarket: PublicKey) {
  const { conn, pm } = chain();
  const mk: any = await pm.fetchMarket(pmMarket);
  if (mk.resolved) return null;
  const [yes, no] = await Promise.all(
    [pm.yesMint(pmMarket) as PublicKey, pm.noMint(pmMarket) as PublicKey].map((m) =>
      conn.getTokenAccountBalance(getAssociatedTokenAddressSync(m, owner)).then((b) => BigInt(b.value.amount)).catch(() => 0n),
    ),
  );
  const pairs = yes < no ? yes : no;
  if (pairs <= 0n) return null;
  return toUnsigned(owner, [await pm.ix.redeemPair({ signer: owner, market: pmMarket, amount: pairs.toString() })], 300_000);
}

// ---------- cover paid as margin ----------

/** Set on a shield's venue byte by the program when its cover was paid into the margin account. */
export const PAID_AS_MARGIN = 0x80;

/** The owner's margin account: where a delegated shield pays at the touch. */
export async function marginOf(owner: PublicKey) {
  const { conn, program, programId } = chain();
  const m: any = await program.account.marginAccount.fetchNullable(marginPda(programId, owner));
  if (!m) return { open: false, balance: 0, restored: 0 };
  const balance = await conn
    .getTokenAccountBalance(marginUsdcPda(programId, owner))
    .then((b) => Number(b.value.amount) / 1e6)
    .catch(() => 0);
  return { open: true, balance, restored: Number(m.restoredTotal) / 1e6 };
}

async function openMarginIx(owner: PublicKey) {
  const { program, programId, mint, authority } = chain();
  return program.methods
    .openMargin()
    .accountsStrict({
      owner,
      config: configPda(programId),
      authority,
      margin: marginPda(programId, owner),
      marginUsdc: marginUsdcPda(programId, owner),
      collateralMint: mint,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

/** Opens the margin account, or moves `usdc` from it back to the wallet. */
export async function buildMargin(owner: PublicKey, action: string, usdc?: number) {
  const { program, programId, mint, authority } = chain();
  if (action === "open") return toUnsigned(owner, [await openMarginIx(owner)], 100_000);
  if (action !== "withdraw") throw new Error("unknown action");
  const amount = Math.floor(Number(usdc) * 1e6);
  if (!(amount > 0)) throw new Error("nothing to withdraw");
  const ata = getAssociatedTokenAddressSync(mint, owner);
  const ix = await program.methods
    .marginWithdraw(new BN(amount))
    .accountsStrict({ owner, config: configPda(programId), authority, margin: marginPda(programId, owner), marginUsdc: marginUsdcPda(programId, owner), ownerUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();
  return toUnsigned(owner, [createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, mint), ix], 100_000);
}

/**
 * The instructions that hand a shield's payout to the margin account: open the account when the owner has
 * none, and delegate the YES shares to the program. A token account has one delegated amount, so the new
 * cover is added to what earlier shields on the same market already delegated.
 */
async function toMarginIxs(owner: PublicKey, yesAta: PublicKey, cover: number): Promise<TransactionInstruction[]> {
  const { conn, programId, authority } = chain();
  const [margin, yes] = await Promise.all([conn.getAccountInfo(marginPda(programId, owner)), getAccount(conn, yesAta).catch(() => null)]);
  const already = yes?.delegate?.equals(authority) ? yes.delegatedAmount : 0n;
  const ixs: TransactionInstruction[] = margin ? [] : [await openMarginIx(owner)];
  ixs.push(createApproveInstruction(yesAta, authority, owner, already + BigInt(cover)));
  return ixs;
}

// ---------- underwriting vault (Earn) ----------

const DAY = 86400;

/** Every series, newest first, with the pools it funds and the owner's position. */
export async function vaultSeries(owner: PublicKey | null) {
  const { conn, program, programId, mint } = chain();
  const now = Math.floor(Date.now() / 1000);
  const big = (v: any) => BigInt(v.toString());
  const [vaults, allocations, positions, marketsRes]: any[] = await Promise.all([
    program.account.vault.all(),
    program.account.allocation.all(),
    owner ? program.account.vaultPosition.all([{ memcmp: { offset: 8, bytes: owner.toBase58() } }]) : [],
    keeper("/markets").catch(() => ({ body: { markets: [] } })),
  ]);
  const market = new Map<string, any>((marketsRes.body.markets ?? []).map((m: any) => [m.address, m]));
  const mine = new Map<string, bigint>(positions.map((p: any) => [p.account.vault.toBase58(), big(p.account.shares)]));
  // A series is named by its Day expiry; anything else is a test series.
  const rows = vaults.filter((v: any) => Number(v.account.vaultId) % DAY === 0);
  const idle: bigint[] = await Promise.all(
    rows.map((v: any) =>
      conn
        .getTokenAccountBalance(vaultUsdcPda(programId, v.publicKey))
        .then((b) => BigInt(b.value.amount))
        .catch(() => 0n),
    ),
  );
  const series = rows.map(({ publicKey, account: a }: any, i: number) => {
    const state = { closeTs: Number(a.depositsCloseTs), settleTs: Number(a.settleTs), totalDeployed: big(a.totalDeployed), settled: a.settled as boolean };
    const shares = mine.get(publicKey.toBase58()) ?? 0n;
    const finalAssets = big(a.finalAssets);
    const finalShares = big(a.finalShares);
    return {
      id: Number(a.vaultId),
      vault: publicKey.toBase58(),
      expiryTs: Number(a.vaultId),
      closeTs: state.closeTs,
      settleTs: state.settleTs,
      phase: seriesPhase(state, now),
      deposits: Number(big(a.totalShares)) / 1e6,
      deployed: Number(state.totalDeployed) / 1e6,
      idle: Number(idle[i]) / 1e6,
      openPools: a.openAllocations as number,
      finalAssets: Number(finalAssets) / 1e6,
      /** Return of a settled series on its deposits, as a fraction. */
      result: a.settled && finalShares > 0n ? Number(finalAssets) / Number(finalShares) - 1 : null,
      pools: allocations
        .filter((x: any) => x.account.vault.equals(publicKey))
        .map((x: any) => {
          const m = market.get(x.account.barrierMarket.toBase58());
          return { market: x.account.barrierMarket.toBase58(), deployed: Number(big(x.account.deployed)) / 1e6, asset: m?.asset ?? "SOL", direction: m?.direction ?? null, strike: m?.strike ?? null, status: m?.status ?? null, poolPrice: m?.poolPrice ?? null };
        })
        .sort((x: any, y: any) => String(x.asset).localeCompare(y.asset) || (x.strike ?? 0) - (y.strike ?? 0)),
      position: shares > 0n ? { shares: Number(shares) / 1e6, value: a.settled ? Number(redeemValue(shares, finalAssets, finalShares)) / 1e6 : Number(shares) / 1e6 } : null,
    };
  });
  return { now, series: series.sort((x: any, y: any) => y.id - x.id) };
}

/** Deposit into a series that is still open, or take a position out (at par before any deploy, pro rata after settlement). */
export async function buildVault(owner: PublicKey, id: number, action: string, usdc?: number) {
  const { program, programId, mint } = chain();
  const vault = vaultPda(programId, BigInt(id));
  const vaultAuthority = vaultAuthorityPda(programId, vault);
  const ownerUsdc = getAssociatedTokenAddressSync(mint, owner);
  const accounts = {
    owner,
    config: configPda(programId),
    vault,
    vaultAuthority,
    vaultUsdc: vaultUsdcPda(programId, vault),
    ownerUsdc,
    position: vaultPositionPda(programId, vault, owner),
    tokenProgram: TOKEN_PROGRAM_ID,
  };
  if (action === "deposit") {
    const amount = Math.floor(Number(usdc) * 1e6);
    if (!(amount >= 1e6)) throw new Error("the smallest deposit is 1 USDC");
    const v: any = await program.account.vault.fetchNullable(vault);
    if (!v) throw new Error("this series does not exist");
    if (Date.now() / 1000 > Number(v.depositsCloseTs) - 20) throw new Error("deposits for this series have closed");
    const ix = await program.methods.vaultDeposit(new BN(amount)).accountsStrict({ ...accounts, collateralMint: mint, systemProgram: SystemProgram.programId }).instruction();
    return toUnsigned(owner, [ix], 150_000);
  }
  if (action !== "withdraw") throw new Error("unknown action");
  const ix = await program.methods.vaultWithdraw().accountsStrict(accounts).instruction();
  return toUnsigned(owner, [createAssociatedTokenAccountIdempotentInstruction(owner, ownerUsdc, owner, mint), ix], 100_000);
}
