import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { poolsFor } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(req: NextRequest) {
  try {
    const owner = req.nextUrl.searchParams.get("owner");
    return ok(await poolsFor(owner ? new PublicKey(owner) : null));
  } catch (e) {
    return fail(e);
  }
}
