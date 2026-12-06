import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { holdingsOf } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(req: NextRequest) {
  try {
    return ok({ holdings: await holdingsOf(new PublicKey(req.nextUrl.searchParams.get("owner") ?? "")) });
  } catch (e) {
    return fail(e);
  }
}
