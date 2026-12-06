// Shared helpers for devnet scripts: Shield program client, PDAs, Pyth posting.
// (M2 moves the reusable parts into @shield/sdk.)
import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";
import { AnchorProvider, Program, Wallet, BN } from "@anchor-lang/core";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import { PYTH_FEED_ID } from "@shield/sdk";
import { collateralMint, devnet, hermes, keeper, pmAmmProgramId, shieldProgramId } from "./env";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PmAmmClient, METAPLEX_PROGRAM_ID } = require("@pm-amm/sdk");

export const SOL_FEED_HEX = PYTH_FEED_ID.SOL;
export const SOL_FEED = "0x" + SOL_FEED_HEX;
export const DIRECTION = { below: 0, above: 1 } as const;
export const STATUS = ["Open", "Touched", "ResolvedYes", "ResolvedNo"] as const;

export function shieldIdl() {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../packages/sdk/src/idl/shield.json"), "utf8"));
}

export function clients(signer: Keypair = keeper(), conn: Connection = devnet()) {
  const wallet = new Wallet(signer);
  const provider = new AnchorProvider(conn, wallet, { commitment: "confirmed" });
  const program = new Program(shieldIdl(), provider) as any;
  const pm = PmAmmClient.fromProvider(provider, pmAmmProgramId(), collateralMint());
  return { conn, wallet, provider, program, pm };
}

const pid = () => shieldProgramId();
export const configPda = () => PublicKey.findProgramAddressSync([Buffer.from("config")], pid())[0];
export const authorityPda = () => PublicKey.findProgramAddressSync([Buffer.from("authority")], pid())[0];

export function barrierPda(feedHex: string, direction: number, strikeE8: bigint, expiryTs: number): PublicKey {
  const strike = Buffer.alloc(8);
  strike.writeBigUInt64LE(strikeE8);
  const expiry = Buffer.alloc(8);
  expiry.writeBigInt64LE(BigInt(expiryTs));
  return PublicKey.findProgramAddressSync(
    [Buffer.from("barrier"), Buffer.from(feedHex, "hex"), Buffer.from([direction]), strike, expiry],
    pid(),
  )[0];
}

export function shieldPda(barrier: PublicKey, owner: PublicKey, shieldId: bigint): PublicKey {
  const id = Buffer.alloc(8);
  id.writeBigUInt64LE(shieldId);
  return PublicKey.findProgramAddressSync([Buffer.from("shield"), barrier.toBuffer(), owner.toBuffer(), id], pid())[0];
}

/** First 8 bytes (LE) of sha256("shield" || barrier). Mirrors state::pm_market_id. */
export function pmMarketId(barrier: PublicKey): bigint {
  const h = createHash("sha256").update(Buffer.from("shield")).update(barrier.toBuffer()).digest();
  return h.readBigUInt64LE(0);
}

export function pmAccounts(pm: any, barrier: PublicKey) {
  const id = pmMarketId(barrier);
  const market: PublicKey = pm.marketPda(id);
  const yesMint: PublicKey = pm.yesMint(market);
  const noMint: PublicKey = pm.noMint(market);
  return {
    id,
    market,
    yesMint,
    noMint,
    vault: pm.marketVault(market) as PublicKey,
    yesMetadata: pm.metadataPda(yesMint) as PublicKey,
    noMetadata: pm.metadataPda(noMint) as PublicKey,
  };
}

export async function createMarketIx(
  program: any,
  pm: any,
  keeperKey: PublicKey,
  priceUpdate: PublicKey,
  a: { direction: number; strikeE8: bigint; expiryTs: number; initialPriceBps: number; name: string },
): Promise<{ ix: TransactionInstruction; barrier: PublicKey; pmMarket: PublicKey }> {
  const barrier = barrierPda(SOL_FEED_HEX, a.direction, a.strikeE8, a.expiryTs);
  const p = pmAccounts(pm, barrier);
  const ix = await program.methods
    .createMarket(
      Array.from(Buffer.from(SOL_FEED_HEX, "hex")),
      a.direction,
      new BN(a.strikeE8.toString()),
      new BN(a.expiryTs),
      a.initialPriceBps,
      a.name,
    )
    .accounts({
      keeper: keeperKey,
      authority: authorityPda(),
      barrierMarket: barrier,
      priceUpdate,
      pmMarket: p.market,
      collateralMint: collateralMint(),
      yesMint: p.yesMint,
      noMint: p.noMint,
      vault: p.vault,
      yesMetadata: p.yesMetadata,
      noMetadata: p.noMetadata,
      tokenMetadataProgram: new PublicKey(METAPLEX_PROGRAM_ID),
      tokenProgram: TOKEN_PROGRAM_ID,
      rent: SYSVAR_RENT_PUBKEY,
      pmAmmProgram: pmAmmProgramId(),
    } as any)
    .instruction();
  return { ix, barrier, pmMarket: p.market };
}

/**
 * Posts fully verified Pyth updates (non-atomic path) and runs `consumer`
 * instructions that read the posted account, then closes the update accounts.
 */
export async function withPostedPrice(
  signer: Keypair,
  updateData: string[],
  consumer: (priceUpdate: PublicKey) => Promise<TransactionInstruction[]>,
  computeUnits = 1_300_000,
  conn: Connection = devnet(),
): Promise<string[]> {
  const receiver = new PythSolanaReceiver({ connection: conn, wallet: new Wallet(signer) as any });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(updateData);
  await builder.addPriceConsumerInstructions(async (getAccount) => {
    const ixs = await consumer(getAccount(SOL_FEED));
    return ixs.map((instruction, i) => ({ instruction, signers: [], computeUnits: i === 0 ? computeUnits : 0 }));
  });
  const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000, tightComputeBudget: false });
  return receiver.provider.sendAll(txs, { skipPreflight: false, commitment: "confirmed" });
}

export type LatestPrice = { priceE8: bigint; expo: number; publishTime: number; data: string[] };

export async function latestSolPrice(): Promise<LatestPrice> {
  const r = await hermes().getLatestPriceUpdates([SOL_FEED], { encoding: "base64", parsed: true });
  const p = r.parsed[0].price;
  return { priceE8: BigInt(p.price), expo: p.expo, publishTime: p.publish_time, data: r.binary.data };
}

export const cuLimit = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

export async function cuOf(conn: Connection, sig: string): Promise<number | undefined> {
  for (let i = 0; i < 10; i++) {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (tx) return tx.meta?.computeUnitsConsumed ?? undefined;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
