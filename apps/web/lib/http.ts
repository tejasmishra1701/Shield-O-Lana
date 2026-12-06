import { NextResponse } from "next/server";

export const ok = (body: unknown, status = 200) => NextResponse.json(body, { status });
export const fail = (e: unknown, status = 400) => {
  const anyE = e as any;
  const logs: string[] | undefined = anyE?.logs ?? anyE?.transactionLogs;
  const anchorLine = logs?.find((l) => l.includes("Error Message") || l.includes("custom program error"));
  return NextResponse.json({ error: anchorLine ?? String(anyE?.message ?? e) }, { status });
};
