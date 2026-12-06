"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, BellRing, Coins, Eye, FileCheck2, LineChart, Undo2 } from "lucide-react";
import { ASSETS, type Asset, estimateLiquidation, selectStrike } from "@shield/sdk";
import { api } from "@/lib/wallet";
import { amount, pct, usd, usdc } from "@/lib/format";
import { BRAND, TAGLINE } from "@/lib/brand";
import { Logo } from "@/components/Logo";
import { WickScene } from "@/components/landing/WickScene";

type Markets = { spot: number; spots?: Partial<Record<Asset, number>>; sigmas?: Partial<Record<Asset, number>>; sigma?: number };
type Week = { summary: { days: number; liquidated: number; wicks: number; premiums: number; payouts: number } };
type Stats = { shields: number; coverSold: number; volumeUsdc: number; markets: number; updatedAt: number };

const NAMES: Record<Asset, string> = { SOL: "Solana", BTC: "Bitcoin", ETH: "Ether" };

export default function Landing() {
  const [m, setM] = useState<Markets | null>(null);
  const [week, setWeek] = useState<Week | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    // An old share link (/?side=long&liq=58.2) still opens its shield: the app lives at /positions now.
    const q = new URLSearchParams(window.location.search);
    if (q.get("side") && q.get("liq")) return window.location.replace(`/positions?${q}`);
    const load = () => api<Markets>("/api/markets").then(setM).catch(() => undefined);
    void load();
    api<Week>("/api/replay?side=long&leverage=10&cover=100").then(setWeek).catch(() => undefined);
    api<Stats>("/api/stats").then(setStats).catch(() => undefined);
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  const spot = m?.spots?.SOL ?? m?.spot ?? null;
  const liq = spot ? estimateLiquidation("long", spot, 10) : null;
  const pick = spot && liq ? selectStrike({ asset: "SOL", side: "long", liq, spot, window: "day" }) : null;
  const strike = pick?.ok ? pick.strike : null;
  const s = week?.summary;
  const live = stats && stats.updatedAt > 0 ? stats : null;

  return (
    <main id="main" tabIndex={-1} className="lp">
      <div className="lp-bg" aria-hidden />

      <section className="lp-hero lp-wrap">
        <div className="lp-hero-copy">
          <p className="lp-pill">
            <span className="lp-pill-dot" />
            Live on Solana devnet
          </p>
          <h1>
            A wick takes your margin. <em>{BRAND} pays it back.</em>
          </h1>
          <p className="lp-lede">
            Buy a shield at your liquidation price. If the market touches it before expiry, you are paid your cover in USDC, even when the price bounces straight back. Priced by a market, settled by a signed Pyth
            price.
          </p>
          <div className="lp-cta">
            <Link className="button primary big" href="/positions?demo=1">
              Try a demo shield
              <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
            </Link>
            <Link className="button big" href="/replay">
              Would {BRAND} have paid?
            </Link>
          </div>
          <p className="lp-fine">Devnet play money. No sign-up, no wallet needed to look around</p>
        </div>
        <div className="lp-hero-art">
          <WickScene spot={spot} liq={liq} strike={strike} cover={100} />
        </div>
      </section>

      <section className="lp-wrap" aria-label="The last 7 days">
        <dl className="lp-proof">
          <div>
            <dt>A 10x SOL long, opened each of the last 7 days</dt>
            <dd className="mono">{s ? `${s.liquidated} of ${s.days}` : "…"}</dd>
            <dd className="lp-proof-k">days it was liquidated</dd>
          </div>
          <div>
            <dt>Of those liquidations</dt>
            <dd className="mono">{s ? s.wicks : "…"}</dd>
            <dd className="lp-proof-k">were wicks: the price came back the same day</dd>
          </div>
          <div>
            <dt>Day shields on 100 USDC of margin</dt>
            <dd className="mono">{s ? usdc(s.premiums) : "…"}</dd>
            <dd className="lp-proof-k">total cost for the week</dd>
          </div>
          <div className="gold">
            <dt>Those shields</dt>
            <dd className="mono">{s ? usdc(s.payouts) : "…"}</dd>
            <dd className="lp-proof-k">paid back to the trader</dd>
          </div>
        </dl>
      </section>

      <section className="lp-wrap lp-section">
        <header className="lp-head">
          <p className="lp-kicker">How it works</p>
          <h2>Cover that sits exactly where the risk is</h2>
          <p>A shield is a barrier market: it pays 1 USDC a share the moment the price touches its strike, and nothing if it never does.</p>
        </header>
        <ol className="lp-steps">
          <li>
            <span className="lp-step-n mono">01</span>
            <h3>Bring a position</h3>
            <p>Type one in from any venue, or watch a Phoenix wallet and {BRAND} reads the liquidation price for you.</p>
          </li>
          <li>
            <span className="lp-step-n mono">02</span>
            <h3>Buy cover at that price</h3>
            <p>The strike sits a hair inside your liquidation price. The premium is the market&apos;s odds of a touch, quoted before you sign.</p>
          </li>
          <li>
            <span className="lp-step-n mono">03</span>
            <h3>A touch pays at once</h3>
            <p>The keeper proves the touch with a signed Pyth price within a second, and your cover is claimable straight away.</p>
          </li>
        </ol>
      </section>

      <section className="lp-wrap lp-section">
        <header className="lp-head">
          <p className="lp-kicker">Why it holds up</p>
          <h2>Built so the payout does not depend on anyone&apos;s goodwill</h2>
        </header>
        <div className="lp-bento">
          <article className="lp-card wide">
            <LineChart size={20} strokeWidth={1.5} aria-hidden />
            <h3>Priced by a market, not a desk</h3>
            <p>Every strike is a pool on the PREDICT pm-AMM. The premium you pay is the pool&apos;s price of a touch, shown next to the fair price from the last week&apos;s volatility.</p>
            <svg className="lp-curve" viewBox="0 0 400 110" aria-hidden>
              <path className="lp-curve-area" d="M0 104 C90 104 130 100 170 60 C190 38 196 12 200 12 C204 12 210 38 230 60 C270 100 310 104 400 104 L400 110 L0 110 Z" />
              <path className="lp-curve-line" d="M0 104 C90 104 130 100 170 60 C190 38 196 12 200 12 C204 12 210 38 230 60 C270 100 310 104 400 104" />
              {[[70, 100], [130, 92], [165, 60], [240, 66], [290, 98], [350, 102]].map(([x, y]) => (
                <circle key={x} className="lp-curve-dot" cx={x} cy={y} r="4" />
              ))}
            </svg>
          </article>
          <article className="lp-card">
            <FileCheck2 size={20} strokeWidth={1.5} aria-hidden />
            <h3>Settled by proof</h3>
            <p>A touch is a signed Pyth price at or through the strike. Anyone can submit it, so if the keeper ever misses one, you can prove it yourself.</p>
          </article>
          <article className="lp-card">
            <Undo2 size={20} strokeWidth={1.5} aria-hidden />
            <h3>Sell it back any time</h3>
            <p>Closed the trade early? Sell the cover to the pool at its current price. You are never locked in until expiry.</p>
          </article>
          <article className="lp-card">
            <BellRing size={20} strokeWidth={1.5} aria-hidden />
            <h3>Alerts when it matters</h3>
            <p>Hear when a shield is touched, when it is about to expire, and when it is time to renew.</p>
          </article>
          <article className="lp-card">
            <Eye size={20} strokeWidth={1.5} aria-hidden />
            <h3>Reads Phoenix, signs nothing there</h3>
            <p>Positions and liquidation prices come from Phoenix on mainnet, read-only. Every transaction is on devnet.</p>
          </article>
          <article className="lp-card wide gold">
            <Coins size={20} strokeWidth={1.5} aria-hidden />
            <h3>Earn the other side</h3>
            <p>Add USDC to a pool and you underwrite its shields. You keep the premiums when the price stays away from the strike.</p>
            <Link className="lp-link" href="/earn">
              See the pools
              <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden />
            </Link>
          </article>
        </div>
      </section>

      <section className="lp-wrap lp-section">
        <header className="lp-head">
          <p className="lp-kicker">Markets</p>
          <h2>Three assets, a ladder of strikes around each price</h2>
        </header>
        <div className="lp-assets">
          {ASSETS.map((a) => {
            const px = m?.spots?.[a] ?? (a === "SOL" ? m?.spot : undefined);
            const vol = m?.sigmas?.[a] ?? (a === "SOL" ? m?.sigma : undefined);
            return (
              <Link key={a} className="lp-asset" href="/markets">
                <span className="lp-asset-h">
                  <b>{a}</b>
                  <span>{NAMES[a]}</span>
                </span>
                <span className="lp-asset-px mono settle" key={px != null ? usd(px) : "none"}>
                  {px != null ? usd(px) : "…"}
                </span>
                <span className="lp-asset-k">{vol != null ? `Volatility ${pct(vol, 0)} a year` : "Pyth price"}</span>
                <ArrowUpRight className="lp-asset-go" size={16} strokeWidth={1.5} aria-hidden />
              </Link>
            );
          })}
        </div>
        {live && (
          <p className="lp-live">
            On devnet so far: <b className="mono">{amount(live.shields, 0)}</b> shields sold, <b className="mono">{usdc(live.coverSold)}</b> of cover, <b className="mono">{amount(live.markets, 0)}</b> markets.{" "}
            <Link href="/stats">All figures</Link>
          </p>
        )}
      </section>

      <section className="lp-wrap">
        <div className="lp-close">
          <Logo size={44} />
          <h2>{TAGLINE}</h2>
          <p>Open a demo position, buy a shield for a few cents of play money, and watch what happens when the price gets there.</p>
          <div className="lp-cta">
            <Link className="button primary big" href="/positions?demo=1">
              Try a demo shield
              <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
            </Link>
            <Link className="button big" href="/docs">
              Read how it works
            </Link>
          </div>
        </div>
      </section>

      <footer className="lp-wrap lp-foot">
        <span className="lp-foot-brand" translate="no">
          <Logo size={18} />
          {BRAND}
        </span>
        <nav aria-label="Footer">
          <Link href="/positions">Positions</Link>
          <Link href="/markets">Markets</Link>
          <Link href="/earn">Earn</Link>
          <Link href="/replay">Replay</Link>
          <Link href="/docs">Docs</Link>
        </nav>
        <span className="lp-foot-note">Devnet play money. Not financial advice</span>
      </footer>
    </main>
  );
}
