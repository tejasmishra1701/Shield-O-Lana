// M2 completion check (SPEC Section 9), against a running keeper:
//  1. the core ladder exists for the current Day and Week expiries;
//  2. GET /quote for a near-spot Demo shield -> POST /markets/ensure -> re-quote;
//  3. a fresh buyer executes the quote (swap + record_shield in one tx) and receives
//     at least cover x (1 - SLIPPAGE) YES;
//  4. with no further action, the keeper touches and resolves the market; the buyer claims.
// Usage: pnpm --filter @shield/scripts exec tsx m2-check.ts [keeperUrl=http://localhost:8787] [cover=2]
import { BN } from "@anchor-lang/core";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CORE_LADDER_DAY, CORE_LADDER_WEEK, SLIPPAGE, dayExpiry, weekExpiry } from "@shield/sdk";
import { collateralMint, keeper } from "./lib/env";
import { authorityPda, clients, cuLimit, explorer, shieldPda } from "./lib/shield";

const K = process.argv[2] ?? "http://localhost:8787";
const COVER = Number(process.argv[3] ?? 2);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const get = async (p: string) => (await fetch(K + p)).json() as Promise<any>;
const post = async (p: string, body: unknown) =>
  (await fetch(K + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`);
  if (!ok) failed = true;
};

async function tokenBal(conn: any, owner: PublicKey, mint: PublicKey): Promise<bigint> {
  return conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner, true)).then((b: any) => BigInt(b.value.amount)).catch(() => 0n);
}

async function main() {
  // --- 1. core ladder ---
  const m = await get("/markets");
  const t = now();
  const day = m.markets.filter((x: any) => x.expiryTs === dayExpiry(t));
  const week = m.markets.filter((x: any) => x.expiryTs === weekExpiry(t));
  const wantDay = CORE_LADDER_DAY.below.length + CORE_LADDER_DAY.above.length;
  const wantWeek = CORE_LADDER_WEEK.below.length + CORE_LADDER_WEEK.above.length;
  console.log(`spot ${m.spot}  sigma ${m.sigma.toFixed(3)}`);
  for (const x of [...day, ...week]) console.log(`  ${x.direction} ${x.strike} exp ${new Date(x.expiryTs * 1000).toISOString()} pool ${x.poolPrice?.toFixed(4)} fair ${x.fairPrice?.toFixed(4)} ${x.status}`);
  check(day.length >= wantDay, `Day ladder: ${day.length}/${wantDay} markets`);
  check(week.length >= wantWeek, `Week ladder: ${week.length}/${wantWeek} markets`);

  // --- 2. quote a near-spot Demo shield ---
  const liq = +(m.spot * (1 - 0.0035)).toFixed(4); // K lands about 0.1% under spot
  const qs = (extra = "") => `/quote?asset=SOL&side=long&liq=${liq}&cover=${COVER}&window=demo${extra}`;
  let q = await get(qs());
  console.log("quote:", JSON.stringify(q));
  if (!q.ok) throw new Error(`quote refused: ${q.reason ?? q.error}`);
  if (!q.exists) {
    const e = await post("/markets/ensure", { direction: q.direction, strike: q.strike, expiry: q.expiry });
    console.log("ensure:", JSON.stringify(e));
    if (e.error) throw new Error(e.error);
    q = await get(qs(`&expiry=${q.expiry}`));
    console.log("re-quote:", JSON.stringify(q));
  }
  if (!q.ok || !q.exists) throw new Error("no executable quote");

  // --- 3. a fresh buyer executes the quote ---
  const k = keeper();
  const { conn, provider } = clients(k);
  const buyer = Keypair.generate();
  const buyerUsdc = getAssociatedTokenAddressSync(collateralMint(), buyer.publicKey);
  await provider.sendAndConfirm(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: buyer.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(k.publicKey, buyerUsdc, buyer.publicKey, collateralMint()),
      createTransferInstruction(getAssociatedTokenAddressSync(collateralMint(), k.publicKey), buyerUsdc, k.publicKey, q.amountIn),
    ),
  );
  const b = clients(buyer, conn);
  const pmMarket = new PublicKey(q.pmMarket);
  const barrier = new PublicKey(q.barrierMarket);
  const yesMint: PublicKey = b.pm.yesMint(pmMarket);
  const noMint: PublicKey = b.pm.noMint(pmMarket);
  const yesAta = getAssociatedTokenAddressSync(yesMint, buyer.publicKey);
  const swapIx = await b.pm.ix.swap({ signer: buyer.publicKey, market: pmMarket, direction: "usdcToYes", amountIn: q.amountIn, minOutput: q.minOutput, creatorAuthority: authorityPda() });
  const recordIx = await b.program.methods
    .recordShield(new BN(1), new BN(q.minOutput), new BN(q.amountIn), 0, Array(32).fill(0))
    .accounts({ owner: buyer.publicKey, barrierMarket: barrier, shield: shieldPda(barrier, buyer.publicKey, 1n), ownerYes: yesAta } as any)
    .instruction();
  const sig = await b.provider.sendAndConfirm(
    new Transaction().add(
      cuLimit(1_400_000),
      createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, yesAta, buyer.publicKey, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, getAssociatedTokenAddressSync(noMint, buyer.publicKey), buyer.publicKey, noMint),
      swapIx,
      recordIx,
    ),
  );
  const yes = await tokenBal(conn, buyer.publicKey, yesMint);
  const floor = BigInt(Math.floor(q.coverRaw * (1 - SLIPPAGE)));
  console.log(`buy: ${Number(q.amountIn) / 1e6} mUSDC -> ${Number(yes) / 1e6} YES ${explorer(sig)}`);
  check(yes >= floor, `quote execution: ${Number(yes) / 1e6} YES >= cover x (1 - SLIPPAGE) = ${Number(floor) / 1e6}`);
  check(yes >= BigInt(q.coverRaw), `quote execution reaches the full cover ${COVER} (informational)`);

  // --- 4. hands off: wait for the keeper to touch and resolve ---
  console.log(`waiting for the keeper (expiry ${new Date(q.expiry * 1000).toISOString()}, grace 600 s)...`);
  let row: any;
  while (now() < q.expiry + 600 + 300) {
    row = (await get("/markets")).markets.find((x: any) => x.address === q.barrierMarket);
    if (row?.status === "ResolvedYes" || row?.status === "ResolvedNo") break;
    await sleep(15_000);
  }
  console.log(`market: ${row?.status} touch ${row?.touchPrice ?? "-"} @ ${row?.touchPublishTime ?? "-"}`);
  check(row?.status === "ResolvedYes", "keeper touched and resolved the near-spot Demo market YES with no manual step");

  if (row?.status === "ResolvedYes") {
    const before = await tokenBal(conn, buyer.publicKey, collateralMint());
    const claimIx = await b.pm.ix.claimWinnings({ signer: buyer.publicKey, market: pmMarket });
    const markIx = await b.program.methods
      .markClaimed()
      .accounts({ owner: buyer.publicKey, barrierMarket: barrier, shield: shieldPda(barrier, buyer.publicKey, 1n) } as any)
      .instruction();
    const csig = await b.provider.sendAndConfirm(new Transaction().add(cuLimit(400_000), claimIx, markIx));
    const gained = (await tokenBal(conn, buyer.publicKey, collateralMint())) - before;
    check(gained === yes, `claim: +${Number(gained) / 1e6} mUSDC for ${Number(yes) / 1e6} YES ${explorer(csig)}`);
  }
  console.log(failed ? "M2 CHECK FAILED" : "M2 CHECK PASSED");
}

main().then(() => process.exit(failed ? 1 : 0), (e) => { console.error(e); process.exit(1); });
