"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/wallet";
import { localTime, pct, usd, usdc } from "@/lib/format";

type M = {
  address: string;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  status: string;
  poolPrice: number | null;
  fairPrice: number | null;
  touchPrice: number | null;
  totalCover: number;
  shieldCount: number;
};

export default function Markets() {
  const [data, setData] = useState<{ spot: number; sigma: number; markets: M[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      api("/api/markets")
        .then((d) => (setData(d), setErr(null)))
        .catch((e) => setErr(e.message));
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  const live = data?.markets.filter((m) => m.status === "Open" || m.status === "Touched") ?? [];
  const groups = [...new Set(live.map((m) => m.expiryTs))].sort((a, b) => a - b);

  return (
    <main>
      <h1>Markets</h1>
      <p className="sub">
        {data ? (
          <>
            SOL {usd(data.spot)} · volatility {pct(data.sigma, 0)} a year. Each market pays 1 USDC per YES share if SOL touches its strike before expiry.
          </>
        ) : (
          err ?? "Loading…"
        )}
      </p>
      {groups.map((exp) => (
        <div className="card" key={exp}>
          <h2>Expires {localTime(exp)}</h2>
          <table>
            <thead>
              <tr>
                <th>Market</th>
                <th>YES price</th>
                <th>Fair price</th>
                <th>Shields</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {live
                .filter((m) => m.expiryTs === exp)
                .sort((a, b) => a.strike - b.strike)
                .map((m) => (
                  <tr key={m.address}>
                    <td>
                      SOL {m.direction === "below" ? "touches" : "touches"} {usd(m.strike)} ({m.direction === "below" ? "down" : "up"})
                    </td>
                    <td className="num">{pct(m.poolPrice)}</td>
                    <td className="num">{pct(m.fairPrice)}</td>
                    <td className="num">
                      {m.shieldCount} · {usdc(m.totalCover)}
                    </td>
                    <td>{m.status === "Touched" ? <span className="pill good">Touched at {usd(m.touchPrice)}</span> : <span className="pill">Open</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </main>
  );
}
