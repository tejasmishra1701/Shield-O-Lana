import { NextRequest } from "next/server";
import { keeper } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // sends confirm on-chain; creating a market takes ~10 s
export async function POST(req: NextRequest) {
  try {
    const r = await keeper("/markets/ensure", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "web" },
      body: JSON.stringify(await req.json()),
    });
    return ok(r.body, r.status);
  } catch (e) {
    return fail(e, 502);
  }
}
