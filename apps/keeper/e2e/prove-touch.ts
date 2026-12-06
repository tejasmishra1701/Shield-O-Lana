// Devnet test for "Prove a touch" (SPEC Section 9, M6): a wallet that is not the keeper proves a touch.
//
//   pnpm --filter @shield/keeper exec tsx e2e/prove-touch.ts [keeperUrl] [webUrl]
//
// With webUrl, the proof is requested and sent through the web app's own routes (/api/tx/prove, /api/send),
// the path the "Prove a touch" button takes.
//
// 1. Wait until SOL has moved a few cents in 40 seconds, then create a market whose strike sits between
//    the old price and the latest one. Creation is proven with the OLD signed price, so the market opens
//    with the strike already crossed by the latest price and the watcher has not touched it yet.
// 2. Ask the keeper's /prove for the proof transactions, built for a fresh wallet.
// 3. Sign and send them with that wallet only, then read the market: Touched, touched_by = the wallet.
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, VersionedTransaction } from "@solana/web3.js";
import { toE8 } from "@shield/sdk";
import { Chain } from "../src/chain.js";

const KEEPER_URL = (process.argv[2] ?? "https://shield-keeper.onrender.com").replace(/\/$/, "");
const WEB_URL = process.argv[3]?.replace(/\/$/, "");
const MIN_MOVE = 0.02;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

async function main() {
  const chain = new Chain();
  const user = Keypair.generate();
  console.log(`keeper url ${KEEPER_URL}${WEB_URL ? `, through web app ${WEB_URL}` : ""}\nprover wallet ${user.publicKey.toBase58()} (fresh, not the keeper)`);

  // 1. A market the latest price has already crossed.
  let old, latest;
  for (let i = 0; ; i++) {
    latest = await chain.latestPrice();
    old = await chain.priceAt(latest.publishTime - 40);
    if (Math.abs(latest.price - old.price) >= MIN_MOVE) break;
    if (i >= 100) throw new Error("SOL did not move 2 cents in 40 s for 5 minutes; run again later");
    await sleep(3000);
  }
  const direction = latest.price > old.price ? ("above" as const) : ("below" as const);
  const strike = Number(((latest.price + old.price) / 2).toFixed(2));
  const expiryTs = now() + 420;
  console.log(`price 40 s ago ${old.price.toFixed(4)}, latest ${latest.price.toFixed(4)} -> market: touch ${direction} ${strike}, expires in 7 min`);
  const created = await chain.createAndSeed({ direction, strikeE8: toE8(strike), expiryTs, initialPriceBps: 5000, name: `SOL${direction === "below" ? "<" : ">"}${strike} prove-test`, seedUsdc: 2, price: old });
  const barrier = created.barrier.toBase58();
  console.log(`created ${barrier} tx=${created.sig}`);

  // 2. The keeper finds the proof and builds the transactions for the prover's wallet.
  const fund = chain.send([SystemProgram.transfer({ fromPubkey: chain.keeper.publicKey, toPubkey: user.publicKey, lamports: 0.03 * LAMPORTS_PER_SOL })], 50_000);
  const r: any = await fetch(WEB_URL ? `${WEB_URL}/api/tx/prove` : `${KEEPER_URL}/prove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ market: barrier, owner: user.publicKey.toBase58() }) }).then((x) => x.json());
  await fund;
  if (!r.found) {
    console.log(`INCONCLUSIVE: keeper returned ${JSON.stringify(r)} (the price moved back, or the watcher was first). Run again.`);
    return 2;
  }
  console.log(`proof: Pyth price ${r.price} at publish_time ${r.publishTime}, ${r.txs.length} transactions`);

  // 3. Only the prover signs. The keeper's key is not used for these transactions.
  const sigs: string[] = [];
  for (const b64 of r.txs as string[]) {
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
    tx.sign([user]);
    if (WEB_URL) {
      const sent: any = await fetch(`${WEB_URL}/api/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: Buffer.from(tx.serialize()).toString("base64"), versioned: true }) }).then((x) => x.json());
      if (!sent.signature) throw new Error(`web send failed: ${JSON.stringify(sent)}`);
      sigs.push(sent.signature);
      continue;
    }
    const bh = await chain.conn.getLatestBlockhash("confirmed");
    const sig = await chain.conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
    const res = await chain.conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
    if (res.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(res.value.err)}`);
    sigs.push(sig);
  }
  console.log(`sent ${sigs.join(", ")}`);

  const acc: any = await (chain.program.account as any).barrierMarket.fetch(new PublicKey(barrier));
  const touchedBy = acc.touchedBy.toBase58();
  const touchPrice = Number(acc.touchPriceE8) / 1e8;
  const crossed = direction === "below" ? touchPrice <= strike : touchPrice >= strike;
  const inWindow = Number(acc.touchPublishTime) >= Number(acc.openTs) && Number(acc.touchPublishTime) <= Number(acc.expiryTs);
  const checks = {
    "status is Touched": acc.status === 1,
    "touched_by is the prover, not the keeper": touchedBy === user.publicKey.toBase58() && touchedBy !== chain.keeper.publicKey.toBase58(),
    "touch price crosses the strike": crossed,
    "publish_time inside the window": inWindow,
  };
  for (const [k, v] of Object.entries(checks)) console.log(`${v ? "ok  " : "FAIL"} ${k}`);
  console.log(`touch price ${touchPrice}, strike ${strike}, touched_by ${touchedBy}`);

  // Hand the leftover SOL back to the treasury.
  const left = await chain.conn.getBalance(user.publicKey);
  if (left > 10_000) {
    const { Transaction } = await import("@solana/web3.js");
    const t = new Transaction().add(SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: chain.keeper.publicKey, lamports: left - 5_000 }));
    t.feePayer = user.publicKey;
    t.recentBlockhash = (await chain.conn.getLatestBlockhash()).blockhash;
    t.sign(user);
    await chain.conn.sendRawTransaction(t.serialize()).catch(() => undefined);
  }
  const pass = Object.values(checks).every(Boolean);
  console.log(pass ? "PASS" : "FAIL");
  return pass ? 0 : 1;
}

main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
