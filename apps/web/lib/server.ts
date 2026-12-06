// Server-only helpers for Next.js route handlers. All RPC traffic goes through here so
// the Helius key never reaches the browser; the browser only signs.
import "server-only";
import { createRequire } from "module";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { authorityPda, shieldPda } from "@shield/sdk";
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

/** swap (USDC -> YES) + record_shield in one transaction (SPIKES S4). Records cover = minOutput, which the swap guarantees. */
export async function buildBuy(owner: PublicKey, q: { pmMarket: string; barrierMarket: string; amountIn: number; minOutput: number }) {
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
    .recordShield(new BN(shieldId.toString()), new BN(q.minOutput), new BN(q.amountIn), 0, Array(32).fill(0))
    .accounts({ owner, barrierMarket: barrier, shield, ownerYes: yesAta })
    .instruction();
  const tx = await toUnsigned(
    owner,
    [
      createAssociatedTokenAccountIdempotentInstruction(owner, yesAta, owner, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(noMint, owner), owner, noMint),
      swap,
      record,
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
      const yes = await conn
        .getTokenAccountBalance(getAssociatedTokenAddressSync(pm.yesMint(pmMarket), owner))
        .then((x) => Number(x.value.amount) / 1e6)
        .catch(() => 0);
      const status = STATUS[b.status as number];
      const touchedTs = Number(b.touchPublishTime);
      const k: any = pool.get(s.barrierMarket.toBase58());
      return {
        shield: publicKey.toBase58(),
        barrierMarket: s.barrierMarket.toBase58(),
        pmMarket: pmMarket.toBase58(),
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
