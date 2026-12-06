import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildVault } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
/** {owner, id, action: "deposit" | "withdraw", amount?} -> {tx} */
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    return ok({ tx: await buildVault(new PublicKey(b.owner), Number(b.id), String(b.action), Number(b.amount)) });
  } catch (e) {
    return fail(e);
  }
}
