import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { balances } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  try {
    return ok(await balances(new PublicKey(req.nextUrl.searchParams.get("owner") ?? "")));
  } catch (e) {
    return fail(e);
  }
}
