"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/wallet";
import { amount, usd, usdc } from "@/lib/format";

import { ASSETS, type Asset } from "@shield/sdk";
type Side = "long" | "short";
type Candle = { time: number; open: number; high: number; low: number; close: number };
type Day = {
  start: number;
  spot: number;
  liq: number;
  strike: number | null;
  sigma: number;
  premium: number;
  touched: boolean;
  touchTime: number | null;
  liquidated: boolean;
  wick: boolean;
  payout: number;
  low: number;
  high: number;
  close: number;
  skipped?: "too_close";
};
type Replay = {
  side: Side;
  leverage: number;
  cover: number;
  source: string;
  days: Day[];
  candles: Candle[];
  summary: { days: number; touched: number; liquidated: number; wicks: number; premiums: number; payouts: number; without: number; withShield: number };
};

const LEVERAGES = [5, 10, 20, 25, 40] as const;
const MARGINS = [50, 100, 500] as const;
const dayLabel = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const signed = (x: number) => (x === 0 ? "0.00 USDC" : `${x > 0 ? "+" : "−"}${amount(Math.abs(x))} USDC`);

export default function ReplayPage() {
  const [asset, setAsset] = useState<Asset>("SOL");
  const [side, setSide] = useState<Side>("long");
  const [leverage, setLeverage] = useState<number>(10);
  const [margin, setMargin] = useState<number>(100);
  const [r, setR] = useState<Replay | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setErr(null);
    api<Replay>(`/api/replay?${new URLSearchParams({ asset, side, leverage: String(leverage), cover: String(margin) })}`)
      .then((d) => !stale && setR(d))
      .catch((e) => !stale && (setR(null), setErr(e.message)));
    return () => {
      stale = true;
    };
  }, [asset, side, leverage, margin]);

  const s = r?.summary;
  const saved = s ? s.withShield - s.without : 0;

  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Would Stave have paid?</h1>
          <p className="sub">
            The last 7 days of {asset}, replayed. Each day at 00:00 UTC a fresh position opens at the day&apos;s first price with a Day shield covering its margin
          </p>
        </div>
        {s && (
          <div className="figure">
            <div className="label">Net effect of a shield over the week</div>
            <div className={`value ${saved > 0 ? "good" : ""}`}>{signed(saved)}</div>
            <div className="meta">{saved > 0 ? "better than going unprotected" : saved < 0 ? "the cost of cover in a week it was not needed" : "no difference"}</div>
          </div>
        )}
      </div>

      <div className="stack">
        <section className="card">
          <div className="replay-controls">
            <label>
              <span className="secondary">Asset</span>
              <div className="seg">
                {ASSETS.map((x) => (
                  <button key={x} className={asset === x ? "on" : ""} aria-pressed={asset === x} onClick={() => setAsset(x)}>
                    {x}
                  </button>
                ))}
              </div>
            </label>
            <label>
              <span className="secondary">Side</span>
              <div className="seg">
                {(["long", "short"] as const).map((x) => (
                  <button key={x} className={side === x ? "on" : ""} aria-pressed={side === x} onClick={() => setSide(x)}>
                    {x === "long" ? "Long" : "Short"}
                  </button>
                ))}
              </div>
            </label>
            <label>
              <span className="secondary">Leverage</span>
              <div className="seg">
                {LEVERAGES.map((x) => (
                  <button key={x} className={leverage === x ? "on" : ""} aria-pressed={leverage === x} onClick={() => setLeverage(x)}>
                    {x}x
                  </button>
                ))}
              </div>
            </label>
            <label>
              <span className="secondary">Margin, USDC</span>
              <div className="seg">
                {MARGINS.map((x) => (
                  <button key={x} className={margin === x ? "on" : ""} aria-pressed={margin === x} onClick={() => setMargin(x)}>
                    {x}
                  </button>
                ))}
              </div>
            </label>
          </div>
          {err && <div className="msg bad">{err}</div>}
          {!r && !err && <p className="loading">Replaying the week…</p>}
          {r && r.days.length > 0 && (
            <>
              <ReplayChart r={r} />
              <div className="legend">
                <span>
                  <i className="l-fair" />
                  {asset} mark price, hourly range
                </span>
                <span>
                  <i className="l-strike" />
                  Shield strike
                </span>
                <span>
                  <i className="l-liq" />
                  Liquidation price
                </span>
                <span>
                  <i className="l-pool" />
                  Shield paid
                </span>
              </div>
            </>
          )}
        </section>

        {s && r && (
          <>
            <div className="stats four">
              <Stat label="Liquidated" value={`${s.liquidated} of ${s.days} days`} meta={s.days < r.days.length ? `${r.days.length - s.days} days were too close to shield` : "Mark price reached the liquidation price"} />
              <Stat label="Wicked out" value={String(s.wicks)} meta="Liquidated, then the day closed back on the safe side" />
              <Stat label="Shields cost" value={usdc(s.premiums)} meta={`${s.days} Day shields at the model price`} />
              <Stat label="Shields paid" value={usdc(s.payouts)} meta={`${s.touched} touched their strike`} tone={s.payouts > 0 ? "good" : ""} />
            </div>
            <div className="stats two">
              <Stat label="Week without a shield" value={signed(s.without)} meta="Margin lost to liquidations" />
              <Stat label="Week with a shield" value={signed(s.withShield)} meta="Margin lost, less premiums, plus payouts" tone={saved > 0 ? "good" : ""} />
            </div>

            <section className="card">
              <div className="card-h">
                <h2>Day by day</h2>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Day, UTC</th>
                    <th className="r">Open</th>
                    <th className="r">Liquidation</th>
                    <th className="r">Strike</th>
                    <th className="r">{side === "long" ? "Day low" : "Day high"}</th>
                    <th className="r">Shield cost</th>
                    <th>Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {r.days.map((d) => (
                    <tr key={d.start}>
                      <td>{dayLabel(d.start)}</td>
                      <td className="num r">{usd(d.spot)}</td>
                      <td className="num r">{usd(d.liq)}</td>
                      <td className="num r">{d.skipped ? "—" : usd(d.strike)}</td>
                      <td className="num r">{usd(side === "long" ? d.low : d.high)}</td>
                      <td className="num r">{d.skipped ? "—" : amount(d.premium)}</td>
                      <td>
                        {d.skipped ? (
                          <span className="state">Liquidation within 1% of the open, no shield</span>
                        ) : d.wick ? (
                          <span className="state good">Wicked out, shield paid {amount(d.payout, 0)}</span>
                        ) : d.liquidated ? (
                          <span className="state good">Liquidated, shield paid {amount(d.payout, 0)}</span>
                        ) : d.touched ? (
                          <span className="state good">Strike touched, shield paid {amount(d.payout, 0)}</span>
                        ) : (
                          <span className="state">Safe, shield expired</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <p className="note">
              A model, not a record of trades. Prices are {r.source} (mainnet, read-only). Each shield is priced at Stave&apos;s fair touch probability from the 7 days before it, plus the 2% pool fee; a live pool
              price also moves with the size of the order. The liquidation price assumes a 1% maintenance margin, and the cover equals the margin.
            </p>
          </>
        )}
      </div>
    </main>
  );
}

function ReplayChart({ r }: { r: Replay }) {
  const W = 960;
  const H = 320;
  const pad = { l: 56, r: 16, t: 16, b: 32 };
  const cs = r.candles;
  const t0 = r.days[0].start;
  const t1 = r.days[r.days.length - 1].start + 86_400;
  const levels = r.days.flatMap((d) => (d.skipped ? [d.liq] : [d.liq, d.strike ?? d.liq]));
  const lo = Math.min(...cs.map((c) => c.low), ...levels);
  const hi = Math.max(...cs.map((c) => c.high), ...levels);
  const span = hi - lo || 1;
  const y0 = lo - span * 0.06;
  const y1 = hi + span * 0.06;
  const x = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const mid = (c: Candle) => x(c.time + 1800);
  const band = `M ${cs.map((c) => `${mid(c)} ${y(c.high)}`).join(" L ")} L ${[...cs].reverse().map((c) => `${mid(c)} ${y(c.low)}`).join(" L ")} Z`;
  const close = `M ${cs.map((c) => `${mid(c)} ${y(c.close)}`).join(" L ")}`;
  const ticks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * (i + 0.5)) / 5);

  return (
    <svg className="chart replay" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="SOL price over the last 7 days with each day's shield strike and liquidation price">
      <g className="grid">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} />
            <text x={pad.l - 12} y={y(v) + 4} textAnchor="end">
              {v.toFixed(1)}
            </text>
          </g>
        ))}
        {r.days.map((d) => (
          <g key={d.start}>
            <line x1={x(d.start)} x2={x(d.start)} y1={pad.t} y2={H - pad.b} />
            <text x={x(d.start + 43_200)} y={H - 8} textAnchor="middle">
              {dayLabel(d.start)}
            </text>
          </g>
        ))}
      </g>
      <path className="band" d={band} />
      <path className="fair" d={close} />
      {r.days.map((d) => (
        <g key={d.start}>
          <line className="liq" x1={x(d.start) + 4} x2={x(d.start + 86_400) - 4} y1={y(d.liq)} y2={y(d.liq)} />
          {!d.skipped && d.strike != null && <line className="strike" x1={x(d.start) + 4} x2={x(d.start + 86_400) - 4} y1={y(d.strike)} y2={y(d.strike)} />}
          {d.touchTime != null && d.strike != null && <circle className="pool" cx={x(d.touchTime + 1800)} cy={y(d.strike)} r={5.5} />}
        </g>
      ))}
    </svg>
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
