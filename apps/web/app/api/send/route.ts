import { NextRequest } from "next/server";
import { sendSigned, sendSignedVersioned } from "@/lib/server";
import { fail, ok } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // sends confirm on-chain; creating a market takes ~10 s
export async function POST(req: NextRequest) {
  try {
    const { tx, versioned } = await req.json();
    return ok({ signature: versioned ? await sendSignedVersioned(tx) : await sendSigned(tx) });
  } catch (e) {
    return fail(e);
  }
}
