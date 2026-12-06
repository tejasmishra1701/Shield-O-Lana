"use client";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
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
  // The main chart shows the fullest ladder, the core strikes for one expiry.
  const core = groups.map((e) => live.filter((m) => m.expiryTs === e)).sort((a, b) => b.length - a.length)[0] ?? [];

  return (
    <main>
      <div className="head">
        <div>
          <h1>Markets</h1>
          <p className="sub">Each market pays 1 USDC per YES share if SOL touches its strike before expiry. The keeper keeps a ladder of strikes around spot</p>
        </div>
        {data && (
          <div className="figure">
            <div className="label">SOL · Pyth</div>
            <div className="value">{usd(data.spot)}</div>
            <div className="meta">Volatility {pct(data.sigma, 0)} a year</div>
          </div>
        )}
      </div>
      {!data && <p className="muted">{err ?? "Loading…"}</p>}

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
            <OddsChart spot={data.spot} markets={core} />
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
                      <td>{m.status === "Touched" ? <span className="state good">Touched at {usd(m.touchPrice)}</span> : <span className="state live">Open</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
    </main>
  );
}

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
          <stop offset="0" stopColor="#ededed" stopOpacity="0.08" />
          <stop offset="1" stopColor="#ededed" stopOpacity="0" />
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
      <path className="fair" d={line} />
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
