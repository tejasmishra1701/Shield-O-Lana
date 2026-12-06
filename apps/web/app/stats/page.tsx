"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/wallet";
import { amount, explorerTx, short, usdc } from "@/lib/format";
import { SkeletonStats } from "@/components/Skeleton";

type Trade = { sig: string; market: string; signer: string; usdc: number; kind: "buy" | "sell"; ts: number };
type Stats = {
  users: number;
  trades: number;
  volumeUsdc: number;
  feesUsdc: number;
  shields: number;
  coverSold: number;
  premiumsUsdc: number;
  payoutsUsdc: number;
  markets: number;
  marketsTouched: number;
  updatedAt: number;
  recent: Trade[];
};

const ago = (ts: number) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};

export default function StatsPage() {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      api<Stats>("/api/stats")
        .then((d) => (setS(d), setErr(null)))
        .catch((e) => setErr(e.message));
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  const indexing = s != null && s.updatedAt === 0;

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Stats</h1>
          <p className="sub">Counted from devnet transactions on Stave&apos;s pm-AMM markets. The keeper&apos;s own seeding and settlement are left out</p>
        </div>
        {s && !indexing && (
          <div className="figure">
            <div className="label">Volume</div>
            <div className="value">{usdc(s.volumeUsdc)}</div>
            <div className="meta">Updated {ago(s.updatedAt / 1000)}</div>
          </div>
        )}
      </div>
      {!s && (err ? <div className="msg banner bad" role="alert">{err}</div> : <SkeletonStats count={4} />)}
      {indexing && <p className="muted">The keeper has just restarted and is reading the chain. Figures appear within a minute</p>}

      {s && !indexing && (
        <div className="stack">
          <div className="stats four">
            <Stat label="Users" value={String(s.users)} meta="Distinct wallets that traded or hold a shield" />
            <Stat label="Trades" value={String(s.trades)} meta="Swaps on Stave markets" />
            <Stat label="Pool fees" value={usdc(s.feesUsdc)} meta="2% of volume, to the pm-AMM and market creator" />
            <Stat label="Markets" value={String(s.markets)} meta={`${s.marketsTouched} touched their strike`} />
          </div>
          <div className="stats">
            <Stat label="Shields bought" value={String(s.shields)} meta={`${usdc(s.premiumsUsdc)} in premiums`} />
            <Stat label="Cover sold" value={usdc(s.coverSold)} meta="Payout promised across all shields" />
            <Stat label="Paid to traders" value={usdc(s.payoutsUsdc)} meta="Cover claimed after a touch" tone={s.payoutsUsdc > 0 ? "good" : ""} />
          </div>

          <section className="card">
            <div className="card-h">
              <h2>
                Recent trades<span className="count">{s.recent.length}</span>
              </h2>
            </div>
            {s.recent.length === 0 ? (
              <div className="empty">No trades yet</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Wallet</th>
                    <th>Trade</th>
                    <th className="r">USDC</th>
                    <th className="r">When</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {s.recent.map((t) => (
                    <tr key={t.sig}>
                      <td className="mono">{short(t.signer)}</td>
                      <td className="secondary">{t.kind === "buy" ? "Bought outcome shares" : "Sold outcome shares"}</td>
                      <td className="num r">{amount(t.usdc)}</td>
                      <td className="r secondary">{ago(t.ts)}</td>
                      <td className="r">
                        <a href={explorerTx(t.sig)} target="_blank" rel="noreferrer">
                          Explorer
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function Stat({ label, value, meta, tone = "" }: { label: string; value: string; meta: string; tone?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className={`value ${tone}`}>{value}</div>
      <div className="meta">{meta}</div>
    </div>
  );
}
