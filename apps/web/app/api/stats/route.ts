import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const r = await keeper("/stats");
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
