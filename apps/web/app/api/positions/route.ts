import { NextRequest } from "next/server";
import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Phoenix positions of a wallet (mainnet, read-only), read by the keeper through the Rise SDK. */
export async function GET(req: NextRequest) {
  try {
    const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
    const r = await keeper(`/positions?wallet=${encodeURIComponent(wallet)}`);
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
