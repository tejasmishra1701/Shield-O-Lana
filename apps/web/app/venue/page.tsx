"use client";
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { estimateLiquidation } from "@shield/sdk";
import { OrderTicket, VenueOrder, loadOrders, saveOrders } from "@/components/OrderTicket";
import { MarginCard } from "@/components/MarginCard";
import { api, useWallet } from "@/lib/wallet";
import { localTime, usd, usdc } from "@/lib/format";
import { BRAND } from "@/lib/brand";

type ShieldRow = { shield: string; status: "Open" | "Touched" | "ResolvedYes" | "ResolvedNo"; claimed: boolean; toMargin: boolean; paidToMargin: boolean; touchPrice: number | null; cover: number; yes: number };

const SNIPPET = `<iframe src="https://staveshield.vercel.app/embed/ticket"
        width="420" height="760" style="border:0"
        title="Order ticket with a liquidation shield"></iframe>`;

export default function Venue() {
  const w = useWallet();
  const [orders, setOrders] = useState<VenueOrder[]>([]);
  const [shields, setShields] = useState<Map<string, ShieldRow>>(new Map());

  const load = useCallback(async () => {
    setOrders(loadOrders());
    if (!w.address) return setShields(new Map());
    const r = await api<{ shields: ShieldRow[] }>(`/api/shields?owner=${w.address}`).catch(() => null);
    if (r) setShields(new Map(r.shields.map((s) => [s.shield, s])));
  }, [w.address]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 8_000);
    return () => clearInterval(t);
  }, [load]);

  const close = (id: string) => (saveOrders(loadOrders().filter((o) => o.id !== id)), void load());

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Venue</h1>
          <p className="sub">
            How {BRAND} looks inside a perp venue&apos;s order ticket: one checkbox adds the shield, one signature places both, and a touch pays straight into the position&apos;s margin. The perp order on this
            page is simulated; the shield, the delegation and the top-up are real devnet transactions
          </p>
        </div>
      </div>
      <div className="venue">
        <OrderTicket onPlaced={load} />
        <div className="stack">
          <section className="card">
            <div className="card-h">
              <h2>
                Open positions<span className="count">{orders.length}</span>
              </h2>
            </div>
            {orders.length === 0 ? (
              <div className="empty">
                No positions yet
                <div className="caption">Place an order with the ticket to see the shield follow it</div>
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Position</th>
                    <th className="r">Margin</th>
                    <th className="r">Liquidation</th>
                    <th>Shield</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => {
                    const s = o.shield ? shields.get(o.shield) : undefined;
                    const restored = s?.paidToMargin ? s.cover : 0;
                    // The top-up is collateral: the same size on more margin is liquidated further away.
                    const liq = restored > 0 ? estimateLiquidation(o.side, o.entry, (o.margin * o.leverage) / (o.margin + restored)) : o.liq;
                    const touched = s && (s.status === "Touched" || s.status === "ResolvedYes");
                    return (
                      <tr key={o.id}>
                        <td>
                          <span className="dir">
                            {o.side === "long" ? <ArrowUp size={16} strokeWidth={1.5} /> : <ArrowDown size={16} strokeWidth={1.5} />}
                            <span className="mono">
                              {o.asset} {o.side} {o.leverage}x
                            </span>
                          </span>
                          <div className="caption">
                            Entry <span className="mono">{usd(o.entry)}</span> · {localTime(o.createdAt)}
                          </div>
                        </td>
                        <td className="num r">
                          {usdc(o.margin + restored)}
                          {restored > 0 && <div className="caption paid">+{usdc(restored)} from the shield</div>}
                        </td>
                        <td className="num r">
                          {usd(liq)}
                          {restored > 0 && <div className="caption">was {usd(o.liq)}</div>}
                        </td>
                        <td>
                          {!o.shield ? (
                            <span className="state">None</span>
                          ) : !s ? (
                            <span className="state live">Shielded</span>
                          ) : s.paidToMargin ? (
                            <span className="state good">Margin topped up</span>
                          ) : touched ? (
                            <span className="state good">{s.claimed ? "Paid out" : s.toMargin ? "Touched, topping up" : "Touched"}</span>
                          ) : s.status === "ResolvedNo" ? (
                            <span className="state">Expired</span>
                          ) : (
                            <span className="state live">Shielded</span>
                          )}
                          {o.shield && (
                            <div className="caption">
                              <span className="barrier" />
                              <span className="mono">{usdc(o.cover)}</span> at <span className="mono">{usd(o.strike)}</span>
                              {s && !touched && s.status !== "ResolvedNo" && o.toMargin ? " · pays into margin" : ""}
                            </div>
                          )}
                        </td>
                        <td className="r">
                          <button className="icon ghost" onClick={() => close(o.id)} aria-label="Close position" title="Close position">
                            <X size={16} strokeWidth={1.5} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
          <MarginCard />
          <section className="card">
            <div className="card-h">
              <h2>Add it to a venue</h2>
            </div>
            <p className="vault-lede">
              The ticket is one component that talks to the {BRAND} program. A venue can embed it as it is, or call the same two steps from its own ticket: buy the shield with the order, and delegate the payout
              so the keeper can deliver it as margin at the touch
            </p>
            <pre className="snippet">
              <code>{SNIPPET}</code>
            </pre>
            <p className="note">
              <a href="/embed/ticket" target="_blank" rel="noreferrer">
                Open the embeddable ticket
              </a>
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
