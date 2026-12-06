import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { vaultSeries } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
/** ?owner= -> every vault series with the pools it funds and the owner's position. */
export async function GET(req: NextRequest) {
  try {
    const o = req.nextUrl.searchParams.get("owner");
    return ok(await vaultSeries(o ? new PublicKey(o) : null));
  } catch (e) {
    return fail(e);
  }
}
