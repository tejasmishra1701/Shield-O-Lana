import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildMargin } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
/** {owner, action: "open" | "withdraw", amount?} -> {tx} */
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    return ok({ tx: await buildMargin(new PublicKey(b.owner), String(b.action), Number(b.amount)) });
  } catch (e) {
    return fail(e);
  }
}
