import { NextRequest } from "next/server";
import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  try {
    const r = await keeper(`/quote?${req.nextUrl.searchParams.toString()}`);
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
