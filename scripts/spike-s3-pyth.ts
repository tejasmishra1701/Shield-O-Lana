// Spike S3: post a latest and a ~10-minute-old SOL/USD update to devnet with
// FULL verification (non-atomic path), and read each one on-chain through
// shield.spike_log_price. Prints the program log line for each.
import * as path from "path";
import * as fs from "fs";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import { PYTH_FEED_ID } from "@shield/sdk";
import { devnet, keeper, hermes as makeHermes } from "./lib/env";

const FEED = "0x" + PYTH_FEED_ID.SOL;

async function postAndRead(label: string, updateData: string[]) {
  const conn = devnet();
  const wallet = new Wallet(keeper());
  const provider = new AnchorProvider(conn, wallet, { commitment: "confirmed" });
  const idl = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../packages/sdk/src/idl/shield.json"), "utf8"));
  const program = new Program(idl, provider);
  const receiver = new PythSolanaReceiver({ connection: conn, wallet: wallet as any });

  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(updateData); // full verification
  await builder.addPriceConsumerInstructions(async (getAccount) => [
    {
      instruction: await program.methods.spikeLogPrice().accounts({ priceUpdate: getAccount(FEED) }).instruction(),
      signers: [],
    },
  ]);
  const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000 });
  const sigs = await receiver.provider.sendAll(txs, { skipPreflight: false, commitment: "confirmed" });
  for (const sig of sigs) {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    const line = tx?.meta?.logMessages?.find((l) => l.includes("feed="));
    if (line) console.log(`[${label}] ${line}\n  tx ${sig}`);
  }
  console.log(`[${label}] ${sigs.length} transactions sent`);
}

async function main() {
  const hermes = makeHermes();
  const latest = await hermes.getLatestPriceUpdates([FEED], { encoding: "base64" });
  console.log("latest publish_time", latest.parsed?.[0]?.price.publish_time, "price", latest.parsed?.[0]?.price.price);
  await postAndRead("latest", latest.binary.data);

  const t = Math.floor(Date.now() / 1000) - 600;
  const old = await hermes.getPriceUpdatesAtTimestamp(t, [FEED], { encoding: "base64" });
  console.log("old publish_time", old.parsed?.[0]?.price.publish_time, "price", old.parsed?.[0]?.price.price);
  await postAndRead("10-min-old", old.binary.data);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
