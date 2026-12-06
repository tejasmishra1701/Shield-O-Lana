"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { estimateLiquidation, selectStrike } from "@shield/sdk";
import { api } from "@/lib/wallet";
import { usd, usdc } from "@/lib/format";
import { Rail } from "@/components/Rail";
import { SkeletonQuote } from "@/components/Skeleton";

type Week = { summary: { days: number; liquidated: number; wicks: number; premiums: number; payouts: number } };

/** First visit: what Shield is, shown with the live price and last week's real numbers. */
export function Hero({ spot, onTry }: { spot: number | null; onTry: () => void }) {
  const [week, setWeek] = useState<Week | null>(null);
  useEffect(() => {
    api<Week>("/api/replay?side=long&leverage=10&cover=100")
      .then(setWeek)
      .catch(() => undefined);
  }, []);

  const liq = spot ? estimateLiquidation("long", spot, 10) : null;
  const pick = spot && liq ? selectStrike({ asset: "SOL", side: "long", liq, spot, window: "day" }) : null;
  const strike = pick?.ok ? pick.strike : null;
  const s = week?.summary;

  return (
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">Liquidation protection for perp traders</p>
        <h1>A wick takes your margin. Stave pays it back</h1>
        <p className="lede">
          Buy a shield at your liquidation price. If SOL touches it before expiry you are paid your cover in USDC, even when the price bounces straight back. Each shield is a barrier market on the PREDICT pm-AMM,
          settled by a signed Pyth price that anyone can submit
        </p>
        <div className="hero-cta">
          <button className="primary" onClick={onTry} disabled={!spot}>
            Try it with a demo position
            <ArrowRight size={16} strokeWidth={1.5} />
          </button>
          <Link className="button" href="/replay">
            Would Stave have paid?
          </Link>
        </div>
        <p className="caption">Devnet play money. No sign-up: a guest wallet is made in this browser, or connect your own</p>
      </div>

      <div className="hero-card">
        <div className="hero-card-h">
          <span>A 10x SOL long opened now</span>
          <span className="mono">{spot ? usd(spot) : "…"}</span>
        </div>
        {spot && liq ? <Rail spot={spot} liq={liq} strike={strike} side="long" /> : <div className="rail" />}
        <div className="hero-week">
          <div className="hero-week-h">The same trade, opened each day of the last 7</div>
          {s ? (
            <div className="kv">
              <span className="k">Liquidated</span>
              <span className="v">
                {s.liquidated} of {s.days} days
              </span>
              <span className="k">Of those, the price came back the same day</span>
              <span className="v">{s.wicks}</span>
              <span className="k">Day shields on 100 USDC of margin cost</span>
              <span className="v">{usdc(s.premiums)}</span>
              <span className="k">Shields paid</span>
              <span className={`v big ${s.payouts > 0 ? "good" : ""}`}>{usdc(s.payouts)}</span>
            </div>
          ) : (
            <SkeletonQuote />
          )}
        </div>
      </div>

      <ol className="hero-steps">
        <li>
          <b>Bring a position</b>
          <span>Type one in, or watch a Phoenix wallet and Stave reads its liquidation price</span>
        </li>
        <li>
          <b>Buy cover at that price</b>
          <span>The premium is the market&apos;s odds of a touch. Sell the cover back any time before expiry</span>
        </li>
        <li>
          <b>A touch pays 1 USDC a share</b>
          <span>The keeper proves it with Pyth within a second. If it ever misses one, you can prove it yourself</span>
        </li>
      </ol>
    </section>
  );
}
