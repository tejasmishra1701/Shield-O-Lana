import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildBuy, keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // sends confirm on-chain; creating a market takes ~10 s
// Re-quotes server-side so the transaction always matches a fresh keeper quote.
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const owner = new PublicKey(b.owner);
    const qs = new URLSearchParams({ asset: String(b.asset ?? "SOL"), side: b.side, liq: String(b.liq), cover: String(b.cover), window: b.window, ...(b.expiry ? { expiry: String(b.expiry) } : {}) });
    const q = (await keeper(`/quote?${qs}`)).body;
    if (!q.ok || !q.exists) return ok({ error: q.error ?? q.reason ?? "market does not exist", quote: q }, 409);
    return ok({ ...(await buildBuy(owner, q, { toMargin: b.toMargin === true, venue: b.venue === 2 ? 2 : 0, ref: typeof b.ref === "string" ? b.ref.slice(0, 64) : undefined })), quote: q });
  } catch (e) {
    return fail(e);
  }
}
