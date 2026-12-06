"use client";
import { useState } from "react";
import { api, useWallet } from "@/lib/wallet";
import { usd } from "@/lib/format";

export type ProveResult = { ok: boolean; text: string; sig?: string };
type Prove =
  | { found: true; strike: number; price: number; publishTime: number; txs: string[] }
  | { found: false; reason: "no_price" | "already_touched" | "resolved" | "grace_over"; strike: number; closest?: number | null };

/** Touch is permissionless: this wallet posts the signed Pyth price and calls touch itself. */
export function ProveButton({ market, onResult }: { market: string; onResult: (r: ProveResult) => void }) {
  const w = useWallet();
  const [phase, setPhase] = useState<"idle" | "searching" | "sending">("idle");

  async function prove() {
    if (!w.address) return;
    setPhase("searching");
    try {
      const r = await api<Prove>("/api/tx/prove", { method: "POST", body: JSON.stringify({ owner: w.address, market }) });
      if (!r.found) {
        const text =
          r.reason === "already_touched"
            ? "This market is already touched"
            : r.reason === "resolved"
              ? "This market is already resolved"
              : r.reason === "grace_over"
                ? "The 10-minute window for late proofs has closed"
                : `No signed Pyth price inside this market's window has reached ${usd(r.strike)}${r.closest != null ? `. The closest found was ${usd(r.closest)}` : ""}`;
        onResult({ ok: false, text });
        return;
      }
      setPhase("sending");
      const sig = await w.signAndSendAll(r.txs);
      const at = new Date(r.publishTime * 1000).toLocaleTimeString();
      onResult({ ok: true, text: `Touch proven by your wallet: Pyth priced it at ${usd(r.price)} at ${at}, through the ${usd(r.strike)} strike.`, sig });
    } catch (e: any) {
      onResult({ ok: false, text: /insufficient|0x1|lamports/i.test(e.message) ? "This wallet needs a little SOL for the proof. Use the faucet, then try again" : e.message });
    } finally {
      setPhase("idle");
    }
  }

  return (
    <button className="small ghost" onClick={prove} disabled={phase !== "idle"} aria-busy={phase !== "idle"} title="Search Pyth's signed price history for a touch and submit the proof from this wallet">
      {phase === "searching" ? "Searching Pyth…" : phase === "sending" ? "Submitting proof…" : "Prove a touch"}
    </button>
  );
}
