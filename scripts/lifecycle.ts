// M1 completion criterion (SPEC Section 9), on devnet:
//  1. create two Demo markets (Below, strikes 0.1% and 20% under spot, expiry now + 10 min),
//     each created and seeded in ONE transaction (see SPIKES S2 gotcha);
//  2. a buyer wallet buys YES in both (swap + record_shield in one transaction, S4);
//  3. watch Hermes; when spot reaches the near strike, post that update and call touch;
//  4. after expiry resolve both (near: YES at once; far: NO after the grace period);
//  5. the buyer claims the near market: +1 mUSDC per YES share; mark_claimed in the same tx.
// Usage: pnpm --filter @shield/scripts exec tsx lifecycle.ts [nearPct=0.1] [farPct=20] [seed=20]
import { BN } from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { collateralMint, keeper, pmAmmProgramId } from "./lib/env";
import {
  DIRECTION,
  STATUS,
  authorityPda,
  clients,
  configPda,
  createMarketIx,
  cuLimit,
  cuOf,
  explorer,
  latestSolPrice,
  shieldPda,
  withPostedPrice,
} from "./lib/shield";

const nearPct = Number(process.argv[2] ?? 0.1) / 100;
const farPct = Number(process.argv[3] ?? 20) / 100;
const SEED = Number(process.argv[4] ?? 20);
const BUY_MICRO = 500_000; // 0.5 mUSDC per market
const DEMO_SECS = 600;
const GRACE = 600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const usd = (e8: bigint) => (Number(e8) / 1e8).toFixed(4);

async function tokenBal(conn: any, owner: PublicKey, mint: PublicKey): Promise<bigint> {
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  return conn.getTokenAccountBalance(ata).then((b: any) => BigInt(b.value.amount)).catch(() => 0n);
}

async function main() {
  const k = keeper();
  const { conn, provider, program, pm } = clients(k);

  // --- one-time setup: config + funded Authority PDA ---
  if (!(await conn.getAccountInfo(configPda()))) {
    const sig = await program.methods
      .initialize(k.publicKey, new BN(GRACE))
      .accounts({ admin: k.publicKey, collateralMint: collateralMint(), pmAmmProgram: pmAmmProgramId() } as any)
      .rpc();
    console.log("initialized config", explorer(sig));
  }
  if ((await conn.getBalance(authorityPda())) < 0.15 * LAMPORTS_PER_SOL) {
    await provider.sendAndConfirm(
      new Transaction().add(SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: authorityPda(), lamports: 0.2 * LAMPORTS_PER_SOL })),
    );
    console.log("funded Authority PDA with 0.2 SOL");
  }

  // --- 1. create + seed two Demo markets ---
  const spot = await latestSolPrice();
  const expiry = now() + DEMO_SECS;
  const nearK = (spot.priceE8 * BigInt(Math.round((1 - nearPct) * 1e6))) / 1_000_000n;
  const farK = (spot.priceE8 * BigInt(Math.round((1 - farPct) * 1e6))) / 1_000_000n;
  console.log(`spot ${usd(spot.priceE8)}  near K ${usd(nearK)}  far K ${usd(farK)}  expiry ${new Date(expiry * 1000).toISOString()}`);

  const markets: { label: string; k: bigint; barrier: PublicKey; pmMarket: PublicKey; bps: number }[] = [];
  for (const [label, strikeE8, bps] of [
    ["near", nearK, 5000],
    ["far", farK, 100],
  ] as const) {
    let created: { barrier: PublicKey; pmMarket: PublicKey } | undefined;
    const sigs = await withPostedPrice(k, (await latestSolPrice()).data, async (priceUpdate) => {
      const c = await createMarketIx(program, pm, k.publicKey, priceUpdate, {
        direction: DIRECTION.below,
        strikeE8,
        expiryTs: expiry,
        initialPriceBps: bps,
        name: `SOL<${usd(strikeE8).slice(0, 7)} demo`,
      });
      created = c;
      const dep = await pm.ix.depositLiquidity({ signer: k.publicKey, market: c.pmMarket, amount: SEED * 1_000_000 });
      return [c.ix, dep];
    });
    const last = sigs[sigs.length - 1];
    console.log(`[create] ${label} barrier ${created!.barrier.toBase58()} pm ${created!.pmMarket.toBase58()} CU=${await cuOf(conn, last)} ${explorer(last)}`);
    markets.push({ label, k: strikeE8, bps, ...created! });
  }

  // --- 2. buyer buys YES in both and records shields ---
  const buyer = Keypair.generate();
  const buyerUsdc = getAssociatedTokenAddressSync(collateralMint(), buyer.publicKey);
  await provider.sendAndConfirm(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: buyer.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(k.publicKey, buyerUsdc, buyer.publicKey, collateralMint()),
      createTransferInstruction(getAssociatedTokenAddressSync(collateralMint(), k.publicKey), buyerUsdc, k.publicKey, 2 * BUY_MICRO),
    ),
  );
  console.log("buyer", buyer.publicKey.toBase58());
  const b = clients(buyer, conn);
  const yesBought: Record<string, bigint> = {};
  for (const m of markets) {
    const yesMint: PublicKey = pm.yesMint(m.pmMarket);
    const noMint: PublicKey = pm.noMint(m.pmMarket);
    const yesAta = getAssociatedTokenAddressSync(yesMint, buyer.publicKey);
    // Estimate output off-chain is M2's job; here: buy, then record what arrived.
    const swapIx = await b.pm.ix.swap({ signer: buyer.publicKey, market: m.pmMarket, direction: "usdcToYes", amountIn: BUY_MICRO, minOutput: 1, creatorAuthority: authorityPda() });
    const pre = [
      cuLimit(1_400_000),
      createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, yesAta, buyer.publicKey, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, getAssociatedTokenAddressSync(noMint, buyer.publicKey), buyer.publicKey, noMint),
      createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, getAssociatedTokenAddressSync(collateralMint(), authorityPda(), true), authorityPda(), collateralMint()),
      createAssociatedTokenAccountIdempotentInstruction(
        buyer.publicKey,
        getAssociatedTokenAddressSync(collateralMint(), new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph"), true),
        new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph"),
        collateralMint(),
      ),
    ];
    // record_shield checks the YES balance, so it must run after the swap in the same tx.
    // Cover = a conservative lower bound; the exact quote search lands in M2.
    const cover = 450_000n; // < YES out for any price <= 1 after the 2% fee; exact quote search is M2
    const recordIx = await b.program.methods
      .recordShield(new BN(1), new BN(cover.toString()), new BN(BUY_MICRO), 0, Array(32).fill(0))
      .accounts({
        owner: buyer.publicKey,
        barrierMarket: m.barrier,
        shield: shieldPda(m.barrier, buyer.publicKey, 1n),
        ownerYes: yesAta,
      } as any)
      .instruction();
    const sig = await b.provider.sendAndConfirm(new Transaction().add(...pre, swapIx, recordIx));
    yesBought[m.label] = await tokenBal(conn, buyer.publicKey, yesMint);
    console.log(`[buy] ${m.label}: ${Number(yesBought[m.label]) / 1e6} YES for 0.5 mUSDC, shield recorded (cover 0.45) CU=${await cuOf(conn, sig)} ${explorer(sig)}`);
  }

  // --- 3. watch for a touch of the near market until expiry ---
  const near = markets[0];
  let touched = false;
  console.log(`watching for SOL <= ${usd(near.k)} until expiry...`);
  while (!touched && now() <= expiry) {
    const p = await latestSolPrice().catch(() => undefined);
    if (p && p.priceE8 <= near.k && p.publishTime <= expiry) {
      const sigs = await withPostedPrice(
        k,
        p.data,
        async (priceUpdate) => [
          await program.methods.touch().accounts({ submitter: k.publicKey, barrierMarket: near.barrier, priceUpdate } as any).instruction(),
        ],
        100_000,
      );
      touched = true;
      console.log(`[touch] near at ${usd(p.priceE8)} (publish ${p.publishTime}) ${explorer(sigs[sigs.length - 1])}`);
    } else {
      await sleep(2000);
    }
  }
  if (!touched) console.log("[touch] near market was NOT touched before expiry; both will resolve NO. Rerun with a smaller nearPct.");

  // --- 4. resolve ---
  const resolveOne = async (m: (typeof markets)[number]) => {
    const sig = await program.methods
      .resolve()
      .accounts({ submitter: k.publicKey, authority: authorityPda(), barrierMarket: m.barrier, pmMarket: m.pmMarket, pmAmmProgram: pmAmmProgramId() } as any)
      .rpc();
    const s = await program.account.barrierMarket.fetch(m.barrier);
    console.log(`[resolve] ${m.label}: ${STATUS[s.status as number]} ${explorer(sig)}`);
  };
  while (now() <= expiry + 2) await sleep(1000);
  if (touched) await resolveOne(near);
  console.log(`waiting for the grace period (${GRACE}s) to resolve untouched markets...`);
  while (now() <= expiry + GRACE + 3) await sleep(5000);
  for (const m of markets) {
    const s = await program.account.barrierMarket.fetch(m.barrier);
    if (STATUS[s.status as number] === "Open") await resolveOne(m);
  }

  // --- 5. claim the YES market ---
  for (const m of markets) {
    const s = await program.account.barrierMarket.fetch(m.barrier);
    if (STATUS[s.status as number] !== "ResolvedYes") continue;
    const before = await tokenBal(conn, buyer.publicKey, collateralMint());
    const claimIx = await b.pm.ix.claimWinnings({ signer: buyer.publicKey, market: m.pmMarket });
    const markIx = await b.program.methods
      .markClaimed()
      .accounts({ owner: buyer.publicKey, barrierMarket: m.barrier, shield: shieldPda(m.barrier, buyer.publicKey, 1n) } as any)
      .instruction();
    const sig = await b.provider.sendAndConfirm(new Transaction().add(cuLimit(400_000), claimIx, markIx));
    const gained = (await tokenBal(conn, buyer.publicKey, collateralMint())) - before;
    const ok = gained === yesBought[m.label];
    console.log(`[claim] ${m.label}: +${Number(gained) / 1e6} mUSDC for ${Number(yesBought[m.label]) / 1e6} YES -> ${ok ? "1 mUSDC per share OK" : "MISMATCH"} ${explorer(sig)}`);
    if (!ok) process.exitCode = 1;
  }
  const finals = await Promise.all(markets.map(async (m) => `${m.label}=${STATUS[(await program.account.barrierMarket.fetch(m.barrier)).status as number]}`));
  console.log("final:", finals.join(" "));
}

main().then(() => process.exit(process.exitCode ?? 0), (e) => { console.error(e); process.exit(1); });
