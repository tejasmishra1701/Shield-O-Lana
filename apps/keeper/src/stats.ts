// Traction figures, rebuilt from the chain on every start (SPEC Section 7: the chain is the source of truth).
// A trade is a successful pm-AMM swap on one of Shield's markets, signed by anyone but the keeper.
import { PublicKey } from "@solana/web3.js";
import type { Chain } from "./chain.js";

export type Trade = { sig: string; market: string; signer: string; usdc: number; kind: "buy" | "sell"; ts: number };
export type ShieldRow = { owner: string; cover: number; premium: number; claimed: boolean };
export type Summary = ReturnType<typeof summarize>;

const SWAP_FEE = 0.02;
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** The USDC leg of a swap, read from the signer's own token balance change. */
export function tradeFromTx(tx: any, sig: string, market: string, mint: string, exclude: Set<string>): Trade | null {
  if (!tx?.meta || tx.meta.err) return null;
  if (!(tx.meta.logMessages ?? []).some((l: string) => l.includes("Instruction: Swap"))) return null;
  const keys = tx.transaction?.message?.staticAccountKeys ?? tx.transaction?.message?.accountKeys ?? [];
  const k0 = keys[0];
  const signer: string | undefined = typeof k0 === "string" ? k0 : k0?.toBase58?.();
  if (!signer || exclude.has(signer)) return null;
  const bal = (rows: any[] | undefined) => {
    const r = (rows ?? []).find((b) => b.owner === signer && b.mint === mint);
    return r ? Number(r.uiTokenAmount.amount) : 0;
  };
  const delta = bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
  if (delta === 0) return null;
  return { sig, market, signer, usdc: Math.abs(delta) / 1e6, kind: delta < 0 ? "buy" : "sell", ts: Number(tx.blockTime ?? 0) };
}

export function summarize(trades: Trade[], shields: ShieldRow[], markets: { status: string }[]) {
  const volumeUsdc = round6(trades.reduce((s, t) => s + t.usdc, 0));
  return {
    users: new Set([...trades.map((t) => t.signer), ...shields.map((s) => s.owner)]).size,
    trades: trades.length,
    volumeUsdc,
    feesUsdc: round6(volumeUsdc * SWAP_FEE),
    shields: shields.length,
    coverSold: round6(shields.reduce((s, x) => s + x.cover, 0)),
    premiumsUsdc: round6(shields.reduce((s, x) => s + x.premium, 0)),
    payoutsUsdc: round6(shields.filter((x) => x.claimed).reduce((s, x) => s + x.cover, 0)),
    markets: markets.length,
    marketsTouched: markets.filter((m) => m.status === "Touched" || m.status === "ResolvedYes").length,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Walks each market's transaction history once, then only the new signatures. */
export class Indexer {
  private trades = new Map<string, Trade>();
  private newest = new Map<string, string>();
  private shields: ShieldRow[] = [];
  private markets: { status: string }[] = [];
  private exclude: Set<string>;
  updatedAt = 0;
  marketsIndexed = 0;

  constructor(private chain: Chain) {
    this.exclude = new Set([chain.keeper.publicKey.toBase58(), chain.authority.toBase58()]);
  }

  async run(markets: { address: string; pmMarket: string; status: string }[]): Promise<string> {
    const mint = this.chain.mint.toBase58();
    let added = 0;
    for (const m of markets) {
      const until = this.newest.get(m.pmMarket);
      // Finished markets that were already walked cannot gain trades.
      if (until && m.status.startsWith("Resolved") && this.done.has(m.pmMarket)) continue;
      const sigs = await this.chain.conn.getSignaturesForAddress(new PublicKey(m.pmMarket), { until, limit: 200 });
      for (const s of sigs.reverse()) {
        if (s.err || this.trades.has(s.signature)) continue;
        const tx = await this.chain.conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        const t = tradeFromTx(tx, s.signature, m.pmMarket, mint, this.exclude);
        if (t) {
          this.trades.set(t.sig, t);
          added++;
        }
        await sleep(120);
      }
      if (sigs.length) this.newest.set(m.pmMarket, sigs[sigs.length - 1].signature);
      if (m.status.startsWith("Resolved")) this.done.add(m.pmMarket);
      await sleep(120);
    }
    const rows = await this.chain.program.account.shield.all();
    this.shields = rows.map(({ account: s }: any) => ({ owner: s.owner.toBase58(), cover: Number(s.cover) / 1e6, premium: Number(s.premiumPaid) / 1e6, claimed: Boolean(s.claimed) }));
    this.markets = markets.map((m) => ({ status: m.status }));
    this.marketsIndexed = markets.length;
    this.updatedAt = Date.now();
    return `trades ${this.trades.size} (+${added})`;
  }
  private done = new Set<string>();

  summary() {
    const trades = [...this.trades.values()];
    return {
      ...summarize(trades, this.shields, this.markets),
      updatedAt: this.updatedAt,
      recent: trades.sort((a, b) => b.ts - a.ts).slice(0, 12),
    };
  }
}
