import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { buildClaim } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // sends confirm on-chain; creating a market takes ~10 s
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    return ok({ tx: await buildClaim(new PublicKey(b.owner), new PublicKey(b.shield)) });
  } catch (e) {
    return fail(e);
  }
}
