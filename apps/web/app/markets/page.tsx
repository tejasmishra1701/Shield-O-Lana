"use client";
import { ASSETS, type Asset } from "@shield/sdk";
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { api, useWallet } from "@/lib/wallet";
import { ProveButton } from "@/components/ProveButton";
import { TradeSheet, TradeTarget } from "@/components/TradeSheet";
import { amount as fmt, explorerTx, localTime, pct, usd, usdc } from "@/lib/format";
import { SkeletonTable } from "@/components/Skeleton";

type M = {
  address: string;
  asset?: Asset;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  status: string;
  poolPrice: number | null;
  fairPrice: number | null;
  touchPrice: number | null;
  totalCover: number;
  shieldCount: number;
  /** False when the pool holds no liquidity (older keepers omit the field). */
  tradable?: boolean;
};

export default function Markets() {
  const [data, setData] = useState<{ spot: number; sigma: number; spots?: Partial<Record<Asset, number>>; sigmas?: Partial<Record<Asset, number>>; markets: M[] } | null>(null);
  const [asset, setAsset] = useState<Asset>("SOL");
  const [err, setErr] = useState<string | null>(null);
  const w = useWallet();
  const [trade, setTrade] = useState<TradeTarget | null>(null);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; sig?: string } | null>(null);

  const loadHoldings = useCallback(async () => {
    if (!w.address) return setHoldings([]);
    const r = await api<{ holdings: Holding[] }>(`/api/holdings?owner=${w.address}`).catch(() => null);
    if (r) setHoldings(r.holdings);
  }, [w.address]);
  useEffect(() => {
    void loadHoldings();
    const t = setInterval(loadHoldings, 20_000);
    return () => clearInterval(t);
  }, [loadHoldings]);

  async function claim(h: Holding) {
    setBusy(h.market);
    setMsg(null);
    try {
      const { tx } = await api<{ tx: string }>("/api/tx/claim-market", { method: "POST", body: JSON.stringify({ owner: w.address, pmMarket: h.pmMarket }) });
      const sig = await w.signAndSend(tx);
      setMsg({ ok: true, text: `Claimed ${usdc(h.status === "ResolvedYes" ? h.yes : h.no)}`, sig });
      await loadHoldings();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    const load = () =>
      api("/api/markets")
        .then((d) => (setData(d), setErr(null)))
        .catch((e) => setErr(e.message));
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  const allLive = data?.markets.filter((m) => m.status === "Open" || m.status === "Touched") ?? [];
  const listed = ASSETS.filter((a) => a === "SOL" || allLive.some((m) => (m.asset ?? "SOL") === a));
  const live = allLive.filter((m) => (m.asset ?? "SOL") === asset);
  const spot = data ? (data.spots?.[asset] ?? data.spot) : null;
  const sigma = data ? (data.sigmas?.[asset] ?? data.sigma) : null;
  const groups = [...new Set(live.map((m) => m.expiryTs))].sort((a, b) => a - b);
  // The main chart shows the fullest ladder, the core strikes for one expiry.
  const core = groups.map((e) => live.filter((m) => m.expiryTs === e)).sort((a, b) => b.length - a.length)[0] ?? [];

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Markets</h1>
          <p className="sub">Each market pays 1 USDC per YES share if the price touches its strike before expiry. The keeper keeps a ladder of strikes around spot</p>
        </div>
        {data && (
          <div className="figure">
            <div className="label">{asset} · Pyth</div>
            <div className="value settle" key={usd(spot)}>{usd(spot)}</div>
            <div className="meta">Volatility {pct(sigma, 0)} a year</div>
          </div>
        )}
      </div>
      {!data && (err ? <div className="msg banner bad" role="alert">{err}</div> : <section className="card"><SkeletonTable rows={6} /></section>)}
      {msg && (
        <div className={`msg banner ${msg.ok ? "good" : "bad"}`} role="status">
          {msg.text} {msg.sig && <a href={explorerTx(msg.sig)} target="_blank" rel="noreferrer">View transaction</a>}
        </div>
      )}

      {listed.length > 1 && (
        <div className="seg picker" role="group" aria-label="Asset">
          {listed.map((a) => (
            <button key={a} className={asset === a ? "on" : ""} aria-pressed={asset === a} onClick={() => setAsset(a)}>
              {a}
            </button>
          ))}
        </div>
      )}
      <div className="stack">
        {data && core.length >= 3 && (
          <section className="card">
            <div className="card-h">
              <h2>
                Odds of a touch by strike<span className="count">expires {localTime(core[0].expiryTs)}</span>
              </h2>
              <div className="legend">
                <span>
                  <i className="l-fair" />
                  Fair price
                </span>
                <span>
                  <i className="l-pool" />
                  Pool price
                </span>
              </div>
            </div>
            <OddsChart spot={spot ?? data.spot} markets={core} />
          </section>
        )}

        {holdings.length > 0 && (
          <section className="card">
            <div className="card-h">
              <h2>
                Your trades<span className="count">{holdings.length}</span>
              </h2>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Market</th>
                  <th className="r">Holding</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => {
                  const side = h.no > 0.000001 ? "no" : "yes";
                  const amount = side === "no" ? h.no : h.yes;
                  const live = h.status === "Open" || h.status === "Touched";
                  const won = (h.status === "ResolvedYes" && side === "yes") || (h.status === "ResolvedNo" && side === "no");
                  const value = h.poolPrice != null ? amount * (side === "yes" ? h.poolPrice : 1 - h.poolPrice) : null;
                  return (
                    <tr key={h.market + side}>
                      <td>
                        <span className="barrier" />
                        {h.asset ?? "SOL"} {side === "yes" ? "touches" : "does not touch"} <span className="mono">{usd(h.strike)}</span>
                        <div className="caption">Expires {localTime(h.expiryTs)}</div>
                      </td>
                      <td className="num r">
                        {fmt(amount)} {side.toUpperCase()}
                      </td>
                      <td className="secondary">
                        {live ? (
                          <>
                            <span className="state live">Open</span> · worth <span className="mono">{usdc(value)}</span> now
                          </>
                        ) : won ? (
                          <span className="state good">Won</span>
                        ) : (
                          <span className="state bad">Lost</span>
                        )}
                      </td>
                      <td className="r">
                        {live && h.expiryTs > Date.now() / 1000 + 30 && (
                          <button className="small" onClick={() => setTrade({ market: h.market, asset: h.asset, direction: h.direction, strike: h.strike, expiryTs: h.expiryTs, sell: { side, amount } })}>
                            Sell
                          </button>
                        )}
                        {won && (
                          <button className="primary small" onClick={() => claim(h)} disabled={busy === h.market} aria-busy={busy === h.market}>
                            {busy === h.market ? "Claiming…" : `Claim ${usdc(amount)}`}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {groups.map((exp) => {
          const ms = live.filter((m) => m.expiryTs === exp).sort((a, b) => b.strike - a.strike);
          return (
            <section className="card" key={exp}>
              <div className="card-h">
                <h2>
                  Expires {localTime(exp)}
                  <span className="count">{ms.length} markets</span>
                </h2>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Strike</th>
                    <th className="r">YES price vs fair</th>
                    <th className="r">Shields</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {ms.map((m) => (
                    <tr key={m.address}>
                      <td>
                        <span className="dir">
                          {m.direction === "below" ? <ArrowDown size={16} strokeWidth={1.5} /> : <ArrowUp size={16} strokeWidth={1.5} />}
                          <span className="mono">{usd(m.strike)}</span>
                          <span className="caption">{m.direction === "below" ? "touch from above" : "touch from below"}</span>
                        </span>
                      </td>
                      <td className="r">
                        <Odds pool={m.poolPrice} fair={m.fairPrice} />
                      </td>
                      <td className="num r secondary">{m.shieldCount > 0 ? `${m.shieldCount} · ${usdc(m.totalCover)}` : "—"}</td>
                      <td>{m.status === "Touched" ? <span className="state good">Touched at {usd(m.touchPrice)}</span> : m.tradable === false && Date.now() / 1000 <= m.expiryTs ? <span className="state">No liquidity</span> : <span className="state live">Open</span>}</td>
                      <td className="r">
                        {m.status === "Open" && Date.now() / 1000 > m.expiryTs && <ProveButton market={m.address} onResult={setMsg} />}
                        {m.status === "Open" && m.tradable !== false && Date.now() / 1000 <= m.expiryTs && (
                          <button className="small" onClick={() => setTrade({ market: m.address, asset: m.asset, direction: m.direction, strike: m.strike, expiryTs: m.expiryTs })}>
                            Trade
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
      {trade && <TradeSheet target={trade} onClose={() => (setTrade(null), void loadHoldings())} onDone={() => void w.refresh()} />}
    </main>
  );
}

type Holding = { asset?: string; market: string; pmMarket: string; direction: "below" | "above"; strike: number; expiryTs: number; status: string; poolPrice: number | null; yes: number; no: number };

function Odds({ pool, fair }: { pool: number | null; fair: number | null }) {
  return (
    <span className="odds">
      <span className="bar" title={`Pool ${pct(pool)}, fair ${pct(fair)}`}>
        {pool != null && <span className="fill" style={{ width: `${Math.min(1, pool) * 100}%` }} />}
        {fair != null && <span className="tick" style={{ left: `${Math.min(1, fair) * 100}%` }} />}
      </span>
      <span className="num">{pct(pool)}</span>
    </span>
  );
}

/** Fair touch odds as a curve peaking at spot, with the pool's price at each strike as a dot. */
function OddsChart({ spot, markets }: { spot: number; markets: M[] }) {
  const W = 960;
  const H = 300;
  const pad = { l: 48, r: 16, t: 16, b: 32 };
  const strikes = markets.map((m) => m.strike);
  const lo = Math.min(...strikes, spot);
  const hi = Math.max(...strikes, spot);
  const span = hi - lo || 1;
  const x0 = lo - span * 0.04;
  const x1 = hi + span * 0.04;
  const x = (v: number) => pad.l + ((v - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - p) * (H - pad.t - pad.b);

  const pts = [...markets.filter((m) => m.fairPrice != null).map((m) => ({ k: m.strike, p: m.fairPrice! })), { k: spot, p: 1 }].sort((a, b) => a.k - b.k);
  const line = smooth(pts.map((q) => [x(q.k), y(q.p)]));
  const area = `${line} L ${x(pts[pts.length - 1].k)} ${y(0)} L ${x(pts[0].k)} ${y(0)} Z`;

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Touch odds by strike">
      <defs>
        <linearGradient id="fairFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopOpacity="0.08" />
          <stop offset="1" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g className="grid">
        {[0, 0.25, 0.5, 0.75, 1].map((g) => (
          <g key={g}>
            <line x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} />
            <text x={pad.l - 12} y={y(g) + 4} textAnchor="end">
              {g * 100}%
            </text>
          </g>
        ))}
      </g>
      <path className="area" d={area} />
      <path className="fair" d={line} pathLength={1} />
      <g className="spot">
        <line x1={x(spot)} x2={x(spot)} y1={pad.t} y2={y(0)} />
        <text x={x(spot) + 8} y={pad.t + 12}>
          Spot {usd(spot)}
        </text>
      </g>
      {markets.map((m) => (
        <g key={m.address}>
          {m.poolPrice != null && <circle className="pool" cx={x(m.strike)} cy={y(Math.min(1, m.poolPrice))} r={5.5} />}
          <text x={x(m.strike)} y={H - 8} textAnchor="middle">
            {m.strike.toFixed(m.strike < 100 ? 1 : 0)}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** Monotone cubic (Fritsch-Carlson): smooth, with no bumps past the data between points. */
function smooth(p: number[][]): string {
  const n = p.length;
  if (n === 0) return "";
  if (n === 1) return `M ${p[0][0]} ${p[0][1]}`;
  const dx = p.slice(1).map((q, i) => q[0] - p[i][0]);
  const sl = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (dx[i] || 1));
  const m = p.map((_, i) => (i === 0 ? sl[0] : i === n - 1 ? sl[n - 2] : sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (sl[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / sl[i];
    const b = m[i + 1] / sl[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * sl[i];
      m[i + 1] = t * b * sl[i];
    }
  }
  let d = `M ${p[0][0]} ${p[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C ${p[i][0] + h} ${p[i][1] + m[i] * h}, ${p[i + 1][0] - h} ${p[i + 1][1] - m[i + 1] * h}, ${p[i + 1][0]} ${p[i + 1][1]}`;
  }
  return d;
}
