// Devnet client for the keeper: Shield program, pm-AMM, Pyth posting, Hermes.
import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";
import type { AnchorProvider as AnchorProviderT } from "@anchor-lang/core";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ASSETS, Asset, Direction, DIRECTION_CODE, PYTH_FEED_ID, STATUS, Status, allocationPda, authorityPda, barrierPda, configPda, fromE8, marginPda, marginUsdcPda, vaultAuthorityPda,
  vaultUsdcPda, vaultPda } from "@shield/sdk";
import { devnet, env, repoRoot, require } from "./env.js";
import { PoolView, poolFromMarket } from "./pool.js";
export type { PoolView };

// Anchor and the pm-AMM SDK only load cleanly as CommonJS (SPEC Section 6, packaging).
const { AnchorProvider, BN, Program, Wallet } = require("@anchor-lang/core");
const { PmAmmClient, METAPLEX_PROGRAM_ID } = require("@pm-amm/sdk");
const pmMath = require("@pm-amm/sdk/math");
const { HermesClient } = require("@pythnetwork/hermes-client");
const { PythSolanaReceiver } = require("@pythnetwork/pyth-solana-receiver");

const feedOf = (asset: Asset) => "0x" + PYTH_FEED_ID[asset];
const ASSET_OF_FEED = new Map<string, Asset>(ASSETS.map((a) => [PYTH_FEED_ID[a], a]));
const PROTOCOL_DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");

export type BarrierView = {
  address: string;
  asset: Asset;
  direction: Direction;
  strikeE8: bigint;
  strike: number;
  openTs: number;
  expiryTs: number;
  pmMarket: string;
  status: Status;
  touchPrice: number | null;
  touchPublishTime: number | null;
  totalCover: number;
  shieldCount: number;
};


export type VaultView = { id: number; closeTs: number; settleTs: number; totalShares: bigint; totalDeployed: bigint; openAllocations: number; settled: boolean; idle: bigint;
  /** False for test series opened before the collateral account was pinned: the program refuses every step on them. */
  pinned: boolean };

export type LatestPrice = { priceE8: bigint; price: number; publishTime: number; data: string[] };

export class Chain {
  readonly conn: Connection;
  readonly keeper: Keypair;
  readonly provider: AnchorProviderT;
  readonly program: any;
  readonly pm: any;
  readonly programId: PublicKey;
  readonly mint: PublicKey;
  readonly authority: PublicKey;
  private hermes: any;
  private receiver: any;

  constructor() {
    this.conn = devnet();
    this.keeper = env.keeper();
    this.provider = new AnchorProvider(this.conn, new Wallet(this.keeper), { commitment: "confirmed" });
    const idl = JSON.parse(fs.readFileSync(path.join(repoRoot, "packages/sdk/src/idl/shield.json"), "utf8"));
    this.program = new Program(idl, this.provider) as any;
    this.programId = env.shieldProgramId();
    this.mint = env.collateralMint();
    this.pm = PmAmmClient.fromProvider(this.provider, env.pmAmmProgramId(), this.mint);
    this.authority = authorityPda(this.programId);
    const key = env.pythApiKey();
    this.hermes = new HermesClient(env.hermesUrl(), key ? { headers: { Authorization: `Bearer ${key}` } } : {});
    this.receiver = new PythSolanaReceiver({ connection: this.conn, wallet: new Wallet(this.keeper) as any });
  }

  // ---------- reads ----------

  async latestPrice(asset: Asset = "SOL"): Promise<LatestPrice> {
    const r = await this.hermes.getLatestPriceUpdates([feedOf(asset)], { encoding: "base64", parsed: true });
    const p = r.parsed[0].price;
    if (p.expo !== -8) throw new Error(`unexpected Pyth exponent ${p.expo}`);
    const priceE8 = BigInt(p.price);
    return { priceE8, price: fromE8(priceE8), publishTime: p.publish_time, data: r.binary.data };
  }

  /** The signed Pyth update nearest after `t` (Hermes serves history, so a past wick can still be proven). */
  async priceAt(t: number, asset: Asset = "SOL"): Promise<LatestPrice> {
    const r = await this.hermes.getPriceUpdatesAtTimestamp(t, [feedOf(asset)], { encoding: "base64", parsed: true });
    const p = r.parsed[0].price;
    if (p.expo !== -8) throw new Error(`unexpected Pyth exponent ${p.expo}`);
    const priceE8 = BigInt(p.price);
    return { priceE8, price: fromE8(priceE8), publishTime: p.publish_time, data: r.binary.data };
  }

  /**
   * The latest price of every asset in one Hermes request (the watcher's tick). The signed data covers all
   * feeds at once, so it is not returned: a touch asks for its own feed's update with `priceAt`.
   */
  async latestAll(): Promise<Record<Asset, { price: number; publishTime: number }>> {
    const r = await this.hermes.getLatestPriceUpdates(ASSETS.map(feedOf), { parsed: true });
    const out = {} as Record<Asset, { price: number; publishTime: number }>;
    for (const row of r.parsed) {
      const asset = ASSET_OF_FEED.get(String(row.id).replace(/^0x/, ""));
      if (!asset) continue;
      if (row.price.expo !== -8) throw new Error(`unexpected Pyth exponent ${row.price.expo}`);
      out[asset] = { price: fromE8(BigInt(row.price.price)), publishTime: row.price.publish_time };
    }
    return out;
  }

  async barrierMarkets(): Promise<BarrierView[]> {
    const all = await this.program.account.barrierMarket.all();
    return all.flatMap(({ publicKey, account: a }: any) => {
      const asset = ASSET_OF_FEED.get(Buffer.from(a.feedId).toString("hex"));
      if (!asset) return [];
      const status = STATUS[a.status as number];
      const touched = status === "Touched" || (status === "ResolvedYes" && Number(a.touchPublishTime) > 0);
      return [{
        address: publicKey.toBase58(),
        asset,
        direction: a.direction === DIRECTION_CODE.below ? "below" : "above",
        strikeE8: BigInt(a.strikeE8.toString()),
        strike: fromE8(BigInt(a.strikeE8.toString())),
        openTs: Number(a.openTs),
        expiryTs: Number(a.expiryTs),
        pmMarket: a.pmMarket.toBase58(),
        status,
        touchPrice: touched ? fromE8(BigInt(a.touchPriceE8.toString())) : null,
        touchPublishTime: touched ? Number(a.touchPublishTime) : null,
        totalCover: Number(a.totalCover) / 1e6,
        shieldCount: a.shieldCount,
      } satisfies BarrierView];
    });
  }

  async pool(pmMarket: string, now = Math.floor(Date.now() / 1000)): Promise<PoolView | null> {
    const mk = await this.pm.fetchMarket(new PublicKey(pmMarket));
    return mk ? poolFromMarket(mk, now) : null;
  }

  /** Fee-unaware YES out (raw) for a net USDC in (raw). */
  estimator(pool: PoolView) {
    return (netIn: number) => pmMath.estimateSwapOutput(pool.reserveYes, pool.reserveNo, pool.lEff, netIn, "yes").output as number;
  }

  /** Fee-unaware YES or NO out (raw) for a net USDC in (raw). */
  buyOutput(pool: PoolView, netIn: number, side: "yes" | "no"): number {
    return pmMath.estimateSwapOutput(pool.reserveYes, pool.reserveNo, pool.lEff, netIn, side).output as number;
  }

  async balances() {
    const ata = getAssociatedTokenAddressSync(this.mint, this.keeper.publicKey);
    const [sol, usdc, authSol] = await Promise.all([
      this.conn.getBalance(this.keeper.publicKey),
      this.conn.getTokenAccountBalance(ata).then((b) => Number(b.value.amount) / 1e6).catch(() => 0),
      this.conn.getBalance(this.authority),
    ]);
    return { treasury: this.keeper.publicKey.toBase58(), sol: sol / LAMPORTS_PER_SOL, musdc: usdc, authoritySol: authSol / LAMPORTS_PER_SOL };
  }

  pmMarketFor(barrier: PublicKey): PublicKey {
    const h = createHash("sha256").update(Buffer.from("shield")).update(barrier.toBuffer()).digest();
    return this.pm.marketPda(h.readBigUInt64LE(0));
  }

  barrierFor(direction: Direction, strikeE8: bigint, expiryTs: number, asset: Asset = "SOL"): PublicKey {
    return barrierPda(this.programId, PYTH_FEED_ID[asset], direction, strikeE8, expiryTs);
  }

  // ---------- writes ----------

  /** Treasury -> wallet mUSDC, refused when the treasury would drop below `floor`. */
  async sendUsdc(to: PublicKey, amountUsdc: number, floor: number): Promise<string> {
    const bal = await this.balances();
    if (bal.musdc - amountUsdc < floor) throw new Error(`treasury low (${bal.musdc.toFixed(2)} mUSDC)`);
    const p = this.keeper.publicKey;
    const toAta = getAssociatedTokenAddressSync(this.mint, to);
    return this.send(
      [
        createAssociatedTokenAccountIdempotentInstruction(p, toAta, to, this.mint),
        createTransferInstruction(getAssociatedTokenAddressSync(this.mint, p), toAta, p, Math.round(amountUsdc * 1e6)),
      ],
      100_000,
    );
  }

  /** Tops a wallet up to `amount` SOL when it holds less than half of that. */
  async sendSolIfLow(to: PublicKey, amount: number): Promise<string | null> {
    if ((await this.conn.getBalance(to)) >= (amount / 2) * LAMPORTS_PER_SOL) return null;
    return this.send([SystemProgram.transfer({ fromPubkey: this.keeper.publicKey, toPubkey: to, lamports: Math.round(amount * LAMPORTS_PER_SOL) })], 50_000);
  }

  /** Helius priority-fee estimate (micro-lamports per CU), with a fallback. */
  async priorityFee(): Promise<number> {
    try {
      const r = await fetch(env.devnetRpc(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getPriorityFeeEstimate",
          params: [{ accountKeys: [env.pmAmmProgramId().toBase58()], options: { priorityLevel: "Medium" } }],
        }),
      }).then((x) => x.json() as any);
      const fee = Math.ceil(Number(r?.result?.priorityFeeEstimate));
      return Number.isFinite(fee) && fee > 0 ? Math.min(fee, 1_000_000) : 10_000;
    } catch {
      return 10_000;
    }
  }

  async send(ixs: TransactionInstruction[], units = 400_000, signers: Keypair[] = []): Promise<string> {
    const tx = new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: await this.priorityFee() }),
      ...ixs,
    );
    return this.provider.sendAndConfirm(tx, signers);
  }

  /** A keeper-signed swap on one of Shield's pools (the rebalancer). Amounts are raw units. */
  async swap(pmMarket: string, direction: "usdcToYes" | "usdcToNo", amountIn: number, minOutput: number): Promise<string> {
    const market = new PublicKey(pmMarket);
    const p = this.keeper.publicKey;
    const atas = [this.pm.yesMint(market) as PublicKey, this.pm.noMint(market) as PublicKey].map((m) => createAssociatedTokenAccountIdempotentInstruction(p, getAssociatedTokenAddressSync(m, p), p, m));
    return this.send([...atas, await this.pm.ix.swap({ signer: p, market, direction, amountIn, minOutput, creatorAuthority: this.authority })], 1_400_000);
  }

  /** Posts fully verified Pyth updates (non-atomic) and runs consumer ixs, then closes the update accounts. */
  async withPostedPrice(updateData: string[], consumer: (priceUpdate: PublicKey) => Promise<TransactionInstruction[]>, units: number, asset: Asset = "SOL"): Promise<string[]> {
    const builder = this.receiver.newTransactionBuilder({ closeUpdateAccounts: true });
    await builder.addPostPriceUpdates(updateData);
    await builder.addPriceConsumerInstructions(async (getAccount: (id: string) => PublicKey) => {
      const ixs = await consumer(getAccount(feedOf(asset)));
      return ixs.map((instruction, i) => ({ instruction, signers: [], computeUnits: i === 0 ? units : 0 }));
    });
    const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: await this.priorityFee(), tightComputeBudget: false });
    return this.receiver.provider.sendAll(txs, { skipPreflight: false, commitment: "confirmed" });
  }

  /** One-time setup the jobs rely on: config exists, the Authority PDA can pay market rent, fee ATAs exist. */
  async ensureSetup(touchGraceSecs: number) {
    if (!(await this.conn.getAccountInfo(configPda(this.programId)))) {
      await this.program.methods
        .initialize(this.keeper.publicKey, new BN(touchGraceSecs))
        .accounts({ admin: this.keeper.publicKey, collateralMint: this.mint, pmAmmProgram: env.pmAmmProgramId() })
        .rpc();
    }
    if ((await this.conn.getBalance(this.authority)) < 0.1 * LAMPORTS_PER_SOL) {
      await this.send([SystemProgram.transfer({ fromPubkey: this.keeper.publicKey, toPubkey: this.authority, lamports: 0.3 * LAMPORTS_PER_SOL })], 50_000);
    }
    const p = this.keeper.publicKey;
    await this.send(
      [this.authority, PROTOCOL_DAO].map((owner) =>
        createAssociatedTokenAccountIdempotentInstruction(p, getAssociatedTokenAddressSync(this.mint, owner, true), owner, this.mint),
      ),
      100_000,
    );
  }

  /** create_market + treasury deposit in ONE transaction (SPIKES S2 gotcha). */
  async createAndSeed(a: { direction: Direction; strikeE8: bigint; expiryTs: number; initialPriceBps: number; name: string; seedUsdc: number; price?: LatestPrice; asset?: Asset }) {
    const asset = a.asset ?? "SOL";
    const barrier = this.barrierFor(a.direction, a.strikeE8, a.expiryTs, asset);
    const pmMarket = this.pmMarketFor(barrier);
    const yesMint: PublicKey = this.pm.yesMint(pmMarket);
    const noMint: PublicKey = this.pm.noMint(pmMarket);
    const latest = a.price ?? (await this.latestPrice(asset));
    const sigs = await this.withPostedPrice(
      latest.data,
      async (priceUpdate) => {
        const create = await this.program.methods
          .createMarket(Array.from(Buffer.from(PYTH_FEED_ID[asset], "hex")), DIRECTION_CODE[a.direction], new BN(a.strikeE8.toString()), new BN(a.expiryTs), a.initialPriceBps, a.name)
          .accounts({
            keeper: this.keeper.publicKey,
            authority: this.authority,
            barrierMarket: barrier,
            priceUpdate,
            pmMarket,
            collateralMint: this.mint,
            yesMint,
            noMint,
            vault: this.pm.marketVault(pmMarket),
            yesMetadata: this.pm.metadataPda(yesMint),
            noMetadata: this.pm.metadataPda(noMint),
            tokenMetadataProgram: new PublicKey(METAPLEX_PROGRAM_ID),
            tokenProgram: TOKEN_PROGRAM_ID,
            rent: SYSVAR_RENT_PUBKEY,
            pmAmmProgram: env.pmAmmProgramId(),
          })
          .instruction();
        const deposit = await this.pm.ix.depositLiquidity({ signer: this.keeper.publicKey, market: pmMarket, amount: Math.round(a.seedUsdc * 1e6) });
        return [create, deposit];
      },
      1_300_000,
      asset,
    );
    return { barrier, pmMarket, sig: sigs[sigs.length - 1] };
  }

  async touch(barrier: string, updateData: string[], asset: Asset = "SOL"): Promise<string> {
    const sigs = await this.withPostedPrice(
      updateData,
      async (priceUpdate) => [
        await this.program.methods.touch().accounts({ submitter: this.keeper.publicKey, barrierMarket: new PublicKey(barrier), priceUpdate }).instruction(),
      ],
      100_000,
      asset,
    );
    return sigs[sigs.length - 1];
  }

  /** The same post-and-touch sequence, built for any wallet to sign and pay for: touch is permissionless. */
  async touchTxsFor(owner: PublicKey, barrier: string, updateData: string[], asset: Asset = "SOL"): Promise<string[]> {
    const wallet = { publicKey: owner, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t };
    const receiver = new PythSolanaReceiver({ connection: this.conn, wallet: wallet as any });
    const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
    await builder.addPostPriceUpdates(updateData);
    await builder.addPriceConsumerInstructions(async (getAccount: (id: string) => PublicKey) => [
      {
        instruction: await this.program.methods.touch().accounts({ submitter: owner, barrierMarket: new PublicKey(barrier), priceUpdate: getAccount(feedOf(asset)) }).instruction(),
        signers: [],
        computeUnits: 100_000,
      },
    ]);
    const txs: { tx: any; signers: any[] }[] = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: await this.priorityFee(), tightComputeBudget: false });
    return txs.map(({ tx, signers }) => {
      if (signers.length) tx.sign(signers);
      return Buffer.from(tx.serialize()).toString("base64");
    });
  }

  async resolve(barrier: string, pmMarket: string): Promise<string> {
    const ix = await this.program.methods
      .resolve()
      .accounts({ submitter: this.keeper.publicKey, authority: this.authority, barrierMarket: new PublicKey(barrier), pmMarket: new PublicKey(pmMarket), pmAmmProgram: env.pmAmmProgramId() })
      .instruction();
    return this.send([ix], 200_000);
  }

  /**
   * Instant claim (SPEC Section 5): once a market is touched its NO tokens are worthless, so the treasury
   * hands the shield's owner one NO per YES and the owner redeems each pair for 1 USDC straight away,
   * without waiting for expiry. One transaction, signed by the treasury here and by the owner after.
   */
  async instantClaimTx(ownerKey: string, shieldKey: string) {
    const owner = new PublicKey(ownerKey);
    const shield = new PublicKey(shieldKey);
    const s: any = await this.program.account.shield.fetch(shield);
    if (!s.owner.equals(owner)) throw new Error("not your shield");
    if (s.claimed) throw new Error("this shield is already claimed");
    const b: any = await this.program.account.barrierMarket.fetch(s.barrierMarket);
    const status = STATUS[b.status as number];
    if (status !== "Touched") throw new Error(status === "ResolvedYes" ? "the market has resolved: use the normal claim" : "the market has not been touched");
    const market: PublicKey = b.pmMarket;
    const yesMint: PublicKey = this.pm.yesMint(market);
    const noMint: PublicKey = this.pm.noMint(market);
    const k = this.keeper.publicKey;
    const raw = (ata: PublicKey) => this.conn.getTokenAccountBalance(ata).then((x) => BigInt(x.value.amount)).catch(() => 0n);
    const yes = await raw(getAssociatedTokenAddressSync(yesMint, owner));
    if (yes === 0n) throw new Error("no YES shares left to claim");
    const treasuryNo = getAssociatedTokenAddressSync(noMint, k);
    const no = await this.sourceNo(market, yes);
    const amount = yes < no ? yes : no;
    if (amount === 0n) throw new Error("the treasury holds no NO for this market; sell the cover or claim after expiry");
    const full = amount === yes;
    const ownerNo = getAssociatedTokenAddressSync(noMint, owner);
    const ixs: TransactionInstruction[] = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: await this.priorityFee() }),
      createAssociatedTokenAccountIdempotentInstruction(owner, ownerNo, owner, noMint),
      createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(this.mint, owner), owner, this.mint),
      createTransferInstruction(treasuryNo, ownerNo, k, amount),
      await this.pm.ix.redeemPair({ signer: owner, market, amount: new BN(amount.toString()) }),
    ];
    // A partial payout leaves the shield open, so the rest can still be claimed at expiry.
    if (full) ixs.push(await this.program.methods.markClaimed().accounts({ owner, barrierMarket: s.barrierMarket, shield }).instruction());
    const tx = new Transaction().add(...ixs);
    tx.feePayer = owner;
    const bh = await this.conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = bh.blockhash;
    tx.lastValidBlockHeight = bh.lastValidBlockHeight;
    tx.partialSign(this.keeper);
    return { tx: tx.serialize({ requireAllSignatures: false }).toString("base64"), amount: Number(amount) / 1e6, full };
  }

  /** After resolution: pull the treasury's LP residuals and redeem winning tokens back to mUSDC. */
  async recycle(pmMarket: string): Promise<string | null> {
    const market = new PublicKey(pmMarket);
    const lp = await this.pm.fetchLpPosition(market, this.keeper.publicKey);
    const p = this.keeper.publicKey;
    const yesMint: PublicKey = this.pm.yesMint(market);
    const noMint: PublicKey = this.pm.noMint(market);
    const atas = [yesMint, noMint].map((m) => createAssociatedTokenAccountIdempotentInstruction(p, getAssociatedTokenAddressSync(m, p), p, m));
    if (!lp) {
      // Liquidity was already withdrawn for an instant claim; the treasury may still hold winning tokens.
      const held = await Promise.all([yesMint, noMint].map((m) => this.conn.getTokenAccountBalance(getAssociatedTokenAddressSync(m, p)).then((x) => BigInt(x.value.amount)).catch(() => 0n)));
      if (held[0] === 0n && held[1] === 0n) return null;
      return this.send([...atas, await this.pm.ix.claimWinnings({ signer: p, market })], 300_000).catch(() => null);
    }
    const ixs: TransactionInstruction[] = [...atas];
    // Residuals before withdraw: withdrawing every share closes the LpPosition account.
    ixs.push(await this.pm.ix.claimLpResiduals({ signer: p, market }));
    if (BigInt(lp.shares.toString()) > 0n) ixs.push(await this.pm.ix.withdrawLiquidity({ signer: p, market, sharesToBurn: lp.shares }));
    ixs.push(await this.pm.ix.claimWinnings({ signer: p, market }));
    try {
      return await this.send(ixs, 600_000);
    } catch {
      // withdraw may be refused after resolution; residuals + winnings alone still return most of the seed.
      return this.send([...atas, await this.pm.ix.claimLpResiduals({ signer: p, market }), await this.pm.ix.claimWinnings({ signer: p, market })], 400_000);
    }
  }

  /**
   * NO tokens in the treasury for a market that has been touched, pulling them out of the pool when short:
   * first the LP residuals, then the treasury's whole liquidity (the market is decided, and that also stops
   * the stale pool selling YES under 1). Returns the treasury's NO balance, which may still be under `need`.
   */
  async sourceNo(market: PublicKey, need: bigint): Promise<bigint> {
    const k = this.keeper.publicKey;
    const yesMint: PublicKey = this.pm.yesMint(market);
    const noMint: PublicKey = this.pm.noMint(market);
    const treasuryNo = getAssociatedTokenAddressSync(noMint, k);
    const raw = () => this.conn.getTokenAccountBalance(treasuryNo).then((x) => BigInt(x.value.amount)).catch(() => 0n);
    let no = await raw();
    if (no >= need) return no;
    const atas = [createAssociatedTokenAccountIdempotentInstruction(k, getAssociatedTokenAddressSync(yesMint, k), k, yesMint), createAssociatedTokenAccountIdempotentInstruction(k, treasuryNo, k, noMint)];
    await this.send([...atas, await this.pm.ix.claimLpResiduals({ signer: k, market })], 300_000).catch(() => undefined);
    no = await raw();
    if (no >= need) return no;
    const lp = await this.pm.fetchLpPosition(market, k).catch(() => null);
    if (lp && BigInt(lp.shares.toString()) > 0n) {
      await this.send([...atas, await this.pm.ix.withdrawLiquidity({ signer: k, market, sharesToBurn: lp.shares })], 400_000).catch(() => undefined);
      no = await raw();
    }
    return no;
  }

  // ---------- cover paid as margin ----------

  /** Unclaimed shields on a market whose owner delegated the YES to the program and holds a margin account. */
  async autoClaimable(barrier: string, pmMarket: string): Promise<{ shield: PublicKey; owner: PublicKey; cover: bigint }[]> {
    const rows: any[] = await this.program.account.shield.all([{ memcmp: { offset: 40, bytes: barrier } }]);
    const yesMint: PublicKey = this.pm.yesMint(new PublicKey(pmMarket));
    const out: { shield: PublicKey; owner: PublicKey; cover: bigint }[] = [];
    for (const { publicKey, account: s } of rows) {
      if (s.claimed) continue;
      const cover = BigInt(s.cover.toString());
      const yes = await getAccount(this.conn, getAssociatedTokenAddressSync(yesMint, s.owner)).catch(() => null);
      if (!yes || !yes.delegate?.equals(this.authority) || yes.delegatedAmount < cover || yes.amount < cover) continue;
      if (!(await this.conn.getAccountInfo(marginPda(this.programId, s.owner)))) continue;
      out.push({ shield: publicKey, owner: s.owner, cover });
    }
    return out;
  }

  /**
   * Pays one delegated shield into its owner's margin account. While the market is only touched the
   * treasury supplies the NO side of each pair; null means it holds too little, and the claim waits for expiry.
   */
  async autoClaim(c: { shield: PublicKey; owner: PublicKey; cover: bigint }, barrier: string, pmMarket: string, touchedOnly: boolean): Promise<string | null> {
    const market = new PublicKey(pmMarket);
    const k = this.keeper.publicKey;
    const yesMint: PublicKey = this.pm.yesMint(market);
    const noMint: PublicKey = this.pm.noMint(market);
    if (touchedOnly && (await this.sourceNo(market, c.cover)) < c.cover) return null;
    const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
    const ix = await this.program.methods
      .autoClaim()
      .accountsStrict({
        payer: k,
        config: configPda(this.programId),
        authority: this.authority,
        barrierMarket: new PublicKey(barrier),
        shield: c.shield,
        pmMarket: market,
        collateralMint: this.mint,
        yesMint,
        noMint,
        pmVault: this.pm.marketVault(market),
        ownerYes: ata(yesMint, c.owner),
        escrowYes: ata(yesMint, this.authority),
        escrowNo: ata(noMint, this.authority),
        authorityUsdc: ata(this.mint, this.authority),
        funderNo: ata(noMint, k),
        margin: marginPda(this.programId, c.owner),
        marginUsdc: marginUsdcPda(this.programId, c.owner),
        tokenProgram: TOKEN_PROGRAM_ID,
        pmAmmProgram: env.pmAmmProgramId(),
      })
      .instruction();
    const atas = [
      [yesMint, this.authority],
      [noMint, this.authority],
      [noMint, k],
    ].map(([mint, owner]) => createAssociatedTokenAccountIdempotentInstruction(k, ata(mint, owner), owner, mint));
    return this.send([...atas, ix], 400_000);
  }

  // ---------- underwriting vault ----------

  vaultKeys(id: number) {
    const vault = vaultPda(this.programId, BigInt(id));
    const auth = vaultAuthorityPda(this.programId, vault);
    return { vault, auth, usdc: vaultUsdcPda(this.programId, vault) };
  }

  async vaults(): Promise<VaultView[]> {
    const all: any[] = await this.program.account.vault.all();
    const big = (v: any) => BigInt(v.toString());
    return Promise.all(
      all.map(async ({ account: a }) => {
        const id = Number(a.vaultId);
        const bal = await this.conn.getTokenAccountBalance(this.vaultKeys(id).usdc).then((b) => BigInt(b.value.amount)).catch(() => null);
        const idle = bal ?? 0n;
        const pinned = bal !== null;
        return { id, closeTs: Number(a.depositsCloseTs), settleTs: Number(a.settleTs), totalShares: big(a.totalShares), totalDeployed: big(a.totalDeployed), openAllocations: a.openAllocations, settled: a.settled, idle, pinned };
      }),
    );
  }

  /** Opens a series and its collateral account. The signer PDA gets SOL for the rent of its LP positions. */
  async vaultCreate(id: number, closeTs: number, settleTs: number): Promise<string> {
    const k = this.vaultKeys(id);
    const p = this.keeper.publicKey;
    const ix = await this.program.methods
      .vaultCreate(new BN(id), new BN(closeTs), new BN(settleTs), new BN(0.04 * LAMPORTS_PER_SOL))
      .accountsStrict({ keeper: p, config: configPda(this.programId), vault: k.vault, vaultAuthority: k.auth, vaultUsdc: k.usdc, collateralMint: this.mint, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
      .instruction();
    return this.send([ix], 200_000);
  }

  private lpPositionOf(market: PublicKey, owner: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync([Buffer.from("lp"), market.toBuffer(), owner.toBuffer()], env.pmAmmProgramId())[0];
  }

  /** Puts `amount` (raw) of a series' idle capital into one of Shield's open pools. */
  async vaultDeploy(id: number, m: { address: string; pmMarket: string }, amount: bigint): Promise<string> {
    const k = this.vaultKeys(id);
    const barrier = new PublicKey(m.address);
    const market = new PublicKey(m.pmMarket);
    const ix = await this.program.methods
      .vaultDeploy(new BN(amount.toString()))
      .accountsStrict({
        keeper: this.keeper.publicKey,
        config: configPda(this.programId),
        vault: k.vault,
        vaultAuthority: k.auth,
        vaultUsdc: k.usdc,
        barrierMarket: barrier,
        allocation: allocationPda(this.programId, k.vault, barrier),
        pmMarket: market,
        collateralMint: this.mint,
        pmVault: this.pm.marketVault(market),
        lpPosition: this.lpPositionOf(market, k.auth),
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        pmAmmProgram: env.pmAmmProgramId(),
      })
      .instruction();
    return this.send([ix], 1_400_000);
  }

  /** The barrier markets a series still has capital in. */
  async vaultAllocations(id: number): Promise<{ barrier: string; deployed: bigint }[]> {
    const rows: any[] = await this.program.account.allocation.all([{ memcmp: { offset: 8, bytes: this.vaultKeys(id).vault.toBase58() } }]);
    return rows.map((r) => ({ barrier: r.account.barrierMarket.toBase58(), deployed: BigInt(r.account.deployed.toString()) }));
  }

  /** Brings a resolved pool's capital back into the series. */
  async vaultUnwind(id: number, m: { address: string; pmMarket: string }): Promise<string> {
    const k = this.vaultKeys(id);
    const p = this.keeper.publicKey;
    const barrier = new PublicKey(m.address);
    const market = new PublicKey(m.pmMarket);
    const yesMint: PublicKey = this.pm.yesMint(market);
    const noMint: PublicKey = this.pm.noMint(market);
    const sides = [yesMint, noMint].map((mint) => getAssociatedTokenAddressSync(mint, k.auth, true));
    const ix = await this.program.methods
      .vaultUnwind()
      .accountsStrict({
        submitter: p,
        config: configPda(this.programId),
        keeper: p,
        vault: k.vault,
        vaultAuthority: k.auth,
        vaultUsdc: k.usdc,
        vaultYes: sides[0],
        vaultNo: sides[1],
        barrierMarket: barrier,
        allocation: allocationPda(this.programId, k.vault, barrier),
        pmMarket: market,
        collateralMint: this.mint,
        yesMint,
        noMint,
        pmVault: this.pm.marketVault(market),
        lpPosition: this.lpPositionOf(market, k.auth),
        tokenProgram: TOKEN_PROGRAM_ID,
        pmAmmProgram: env.pmAmmProgramId(),
      })
      .instruction();
    const atas = [yesMint, noMint].map((mint, i) => createAssociatedTokenAccountIdempotentInstruction(p, sides[i], k.auth, mint));
    return this.send([...atas, ix], 600_000);
  }

  async vaultSettle(id: number): Promise<string> {
    const k = this.vaultKeys(id);
    const ix = await this.program.methods
      .vaultSettle()
      .accountsStrict({ submitter: this.keeper.publicKey, config: configPda(this.programId), vault: k.vault, vaultAuthority: k.auth, vaultUsdc: k.usdc })
      .instruction();
    return this.send([ix], 100_000);
  }
}
