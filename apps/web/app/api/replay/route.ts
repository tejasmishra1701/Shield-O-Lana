import { NextRequest } from "next/server";
import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** "Would Shield have paid?": the keeper replays the last 7 days of SOL mark price for a given side and leverage. */
export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams;
    const qs = new URLSearchParams({ side: q.get("side") ?? "", leverage: q.get("leverage") ?? "", cover: q.get("cover") ?? "100", asset: q.get("asset") ?? "SOL" });
    const r = await keeper(`/replay?${qs}`);
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
