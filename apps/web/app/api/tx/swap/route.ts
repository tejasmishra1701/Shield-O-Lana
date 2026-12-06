import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildSwap, keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Re-quotes server-side so the transaction always matches a fresh keeper quote.
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const owner = new PublicKey(b.owner);
    const qs = new URLSearchParams({ market: String(b.market), direction: String(b.direction), amount: String(b.amount) });
    const r = await keeper(`/swap-quote?${qs}`);
    if (!r.body.ok) return ok({ error: r.body.error ?? "no quote" }, 409);
    return ok({ tx: await buildSwap(owner, r.body), quote: r.body });
  } catch (e) {
    return fail(e);
  }
}
