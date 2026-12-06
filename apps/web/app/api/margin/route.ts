import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { marginOf } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
/** ?owner= -> the owner's margin account. */
export async function GET(req: NextRequest) {
  try {
    return ok(await marginOf(new PublicKey(req.nextUrl.searchParams.get("owner") ?? "")));
  } catch (e) {
    return fail(e);
  }
}
