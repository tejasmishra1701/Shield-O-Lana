import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildLpDeposit, buildLpRedeem, buildLpWithdraw } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** {owner, pmMarket, action: "deposit" | "withdraw" | "redeem", amount?} -> {tx}; tx is null when a redeem has nothing to do. */
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const owner = new PublicKey(b.owner);
    const market = new PublicKey(b.pmMarket);
    if (b.action === "deposit") return ok({ tx: await buildLpDeposit(owner, market, Number(b.amount)) });
    if (b.action === "withdraw") return ok({ tx: await buildLpWithdraw(owner, market) });
    if (b.action === "redeem") return ok({ tx: await buildLpRedeem(owner, market) });
    return ok({ error: "unknown action" }, 400);
  } catch (e) {
    return fail(e);
  }
}
