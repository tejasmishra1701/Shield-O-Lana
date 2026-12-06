import { NextRequest } from "next/server";
import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** "Prove a touch": the keeper looks for a signed Pyth price that reached the strike and returns the
 *  post-and-touch transactions for the caller's own wallet to sign. The keeper signs nothing here. */
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const r = await keeper("/prove", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner: b.owner, market: b.market }) });
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
