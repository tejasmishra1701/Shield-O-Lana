"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { ASSETS, type Asset, estimateLiquidation, selectStrike } from "@shield/sdk";
import { api } from "@/lib/wallet";
import { amount, pct, usd, usdc } from "@/lib/format";
import { BRAND, TAGLINE } from "@/lib/brand";
import { Logo } from "@/components/Logo";
import { WickScene } from "@/components/landing/WickScene";
import { InstallButton } from "@/components/InstallButton";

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
      <section className="lp-hero lp-wrap">
        <div className="lp-hero-copy">
          <h1>
            <span>A wick takes your margin.</span> {BRAND} pays it back
          </h1>
          <p className="lp-lede">
            Buy a shield at your liquidation price. If the market touches it before expiry, you are paid your cover in USDC, even when the price bounces straight back.
          </p>
          <div className="lp-cta">
            <Link className="button primary big" href="/positions?demo=1">
              Try a demo shield
            </Link>
            <Link className="button big" href="/replay">
              Would {BRAND} have paid?
            </Link>
          </div>
        </div>
        <div className="lp-hero-art">
          <WickScene spot={spot} liq={liq} strike={strike} cover={100} />
        </div>
      </section>

      <section className="lp-wrap" aria-label="The last 7 days">
        <dl className="lp-proof">
          <div>
            <dt>A 10x SOL long, opened on each of the last 7 days</dt>
            <dd className="mono">{s ? `${s.liquidated} of ${s.days}` : "…"}</dd>
            <dd className="lp-proof-k">days it was liquidated</dd>
          </div>
          <div>
            <dt>Of those liquidations</dt>
            <dd className="mono">{s ? s.wicks : "…"}</dd>
            <dd className="lp-proof-k">were wicks, with the price back the same day</dd>
          </div>
          <div>
            <dt>Day shields on 100 USDC of margin</dt>
            <dd className="mono">{s ? usdc(s.premiums) : "…"}</dd>
            <dd className="lp-proof-k">total cost for the week</dd>
          </div>
          <div className="paid">
            <dt>Those shields</dt>
            <dd className="mono">{s ? usdc(s.payouts) : "…"}</dd>
            <dd className="lp-proof-k">paid back to the trader</dd>
          </div>
        </dl>
      </section>

      <section className="lp-wrap lp-section">
        <header className="lp-head">
          <h2>Cover that sits where the risk is</h2>
          <p>A shield is a barrier market. It pays 1 USDC a share the moment the price touches its strike, and nothing if it never does.</p>
        </header>
        <ol className="lp-steps">
          <li>
            <span className="lp-step-n mono">01</span>
            <h3>Bring a position</h3>
            <p>Type one in from any venue, or watch a Phoenix wallet and {BRAND} reads its liquidation price</p>
          </li>
          <li>
            <span className="lp-step-n mono">02</span>
            <h3>Buy cover at that price</h3>
            <p>The strike sits a hair inside your liquidation price. The premium is the market&apos;s odds of a touch, quoted before you sign.</p>
          </li>
          <li>
            <span className="lp-step-n mono">03</span>
            <h3>A touch pays at once</h3>
            <p>The keeper proves the touch with a signed Pyth price within a second, and your cover is claimable straight away</p>
          </li>
        </ol>
      </section>

      <section className="lp-wrap lp-section">
        <header className="lp-head">
          <h2>The payout does not depend on anyone&apos;s goodwill</h2>
        </header>
        <dl className="lp-rows">
          <div>
            <dt>Priced by a market, not a desk</dt>
            <dd>Every strike is a pool on the PREDICT pm-AMM. The premium you pay is the pool&apos;s price of a touch, shown next to the fair price from the last week&apos;s volatility.</dd>
          </div>
          <div>
            <dt>Settled by proof</dt>
            <dd>A touch is a signed Pyth price at or through the strike. Anyone can submit it, so if the keeper ever misses one, you can prove it yourself.</dd>
          </div>
          <div>
            <dt>Sell it back any time</dt>
            <dd>Closed the trade early? Sell the cover to the pool at its current price. You are never locked in until expiry.</dd>
          </div>
          <div>
            <dt>Alerts when it matters</dt>
            <dd>Hear when a shield is touched, when it is about to expire, and when it is time to renew</dd>
          </div>
          <div>
            <dt>Reads Phoenix, signs nothing there</dt>
            <dd>Positions and liquidation prices come from Phoenix on mainnet, read-only. Every transaction is on devnet.</dd>
          </div>
          <div>
            <dt>Earn the other side</dt>
            <dd>
              Add USDC to a pool and you underwrite its shields. You keep the premiums when the price stays away from the strike. <Link href="/earn">See the pools</Link>
            </dd>
          </div>
        </dl>
      </section>

      <section className="lp-wrap lp-section">
        <header className="lp-head">
          <h2>Three assets, a ladder of strikes around each price</h2>
        </header>
        <div className="lp-assets">
          {ASSETS.map((a) => {
            const px = m?.spots?.[a] ?? (a === "SOL" ? m?.spot : undefined);
            const vol = m?.sigmas?.[a] ?? (a === "SOL" ? m?.sigma : undefined);
            return (
              <Link key={a} className="lp-asset" href="/markets">
                <b>{a}</b>
                <span className="lp-asset-k">
                  {NAMES[a]}
                  {vol != null ? `, volatility ${pct(vol, 0)} a year` : ""}
                </span>
                <span className="lp-asset-px mono settle" key={px != null ? usd(px) : "none"}>
                  {px != null ? usd(px) : "…"}
                </span>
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
          <div>
            <h2>{TAGLINE}</h2>
            <p>Open a demo position, buy a shield for a few cents of play money, and watch what happens when the price gets there</p>
          </div>
          <div className="lp-cta">
            <Link className="button primary big" href="/positions?demo=1">
              Try a demo shield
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
        <InstallButton label />
        <span className="lp-foot-note">Devnet play money. Not financial advice</span>
      </footer>
    </main>
  );
}
