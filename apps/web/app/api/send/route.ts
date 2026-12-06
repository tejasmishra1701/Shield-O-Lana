import { NextRequest } from "next/server";
import { sendSigned } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  try {
    const { tx } = await req.json();
    return ok({ signature: await sendSigned(tx) });
  } catch (e) {
    return fail(e);
  }
}
