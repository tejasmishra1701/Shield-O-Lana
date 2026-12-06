import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildClaimMarket } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    return ok({ tx: await buildClaimMarket(new PublicKey(b.owner), new PublicKey(b.pmMarket)) });
  } catch (e) {
    return fail(e);
  }
}
