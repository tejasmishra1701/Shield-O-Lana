"use client";
import { OrderTicket } from "@/components/OrderTicket";
import { BRAND } from "@/lib/brand";

/** The order ticket on its own, for a venue to embed in an iframe. */
export default function EmbedTicket() {
  return (
    <main id="main" tabIndex={-1} className="embed">
      <OrderTicket />
      <p className="note">
        Liquidation shield by{" "}
        <a href="/" target="_blank" rel="noreferrer">
          {BRAND}
        </a>
        . Devnet play money
      </p>
    </main>
  );
}
