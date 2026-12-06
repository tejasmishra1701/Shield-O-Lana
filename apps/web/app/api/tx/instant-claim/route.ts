import { NextRequest } from "next/server";
import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Instant claim: after a touch the treasury supplies the NO side, so the owner redeems YES + NO pairs for
 *  1 USDC each without waiting for expiry. The keeper signs the NO transfer; the owner signs the rest. */
export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const r = await keeper("/instant-claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner: b.owner, shield: b.shield }) });
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
