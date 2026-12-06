// Keeper jobs (SPEC Section 7): ladder, watcher, resolver, plus the quote/ensure logic behind the API.
import {
  Asset,
  CORE_LADDER_DAY,
  CORE_LADDER_WEEK,
  DEMO_STRIKE_STEP,
  Direction,
  SEED_USDC,
  STRIKE_STEP,
  Side,
  TOUCH_GRACE,
  Window,
  dayExpiry,
  demoExpiry,
  initPriceBps,
  ladderStrikes,
  quoteBuy,
  quoteSell,
  replay,
  type Candle,
  swapFee,
  SLIPPAGE,
  SwapDirection,
  selectStrike,
  sigmaFromCloses,
  toE8,
  touchProbability,
  weekExpiry,
} from "@shield/sdk";
import { BarrierView, Chain, LatestPrice } from "./chain.js";
import { missingLadderPoints } from "./ladder.js";
import { env, require } from "./env.js";

const now = () => Math.floor(Date.now() / 1000);
const log = (job: string, msg: string) => console.log(`${new Date().toISOString()} [${job}] ${msg}`);
const DEMO_BUCKET = 300;
const FALLBACK_SIGMA = 0.8;
const DEMO_MAX_INIT_BPS = 5000;
const QUOTE_LEAD_SECS = 20;

export class Keeper {
  readonly chain = new Chain();
  readonly heartbeats: Record<string, { at: number; ok: boolean; note?: string }> = {};
  private markets: BarrierView[] = [];
  private marketsAt = 0;
  private sigma = { value: FALLBACK_SIGMA, at: 0, source: "fallback" };
  private spot: LatestPrice | null = null;
  private inFlight = new Set<string>();
  private failures = new Map<string, number>();
  private creating: Promise<unknown> = Promise.resolve();

  beat(job: string, ok: boolean, note?: string) {
    this.heartbeats[job] = { at: now(), ok, note };
  }

  async listMarkets(maxAgeMs = 10_000): Promise<BarrierView[]> {
    if (Date.now() - this.marketsAt > maxAgeMs) {
      this.markets = await this.chain.barrierMarkets();
      this.marketsAt = Date.now();
    }
    return this.markets;
  }

  async latest(maxAgeMs = 3_000): Promise<LatestPrice> {
    if (!this.spot || Date.now() - this.spot.publishTime * 1000 > maxAgeMs) this.spot = await this.chain.latestPrice();
    return this.spot;
  }

  /** Realised 1h vol over 7 days from Phoenix candles (mainnet, read-only), cached 30 min. */
  async sigmaAnnual(): Promise<number> {
    if (Date.now() - this.sigma.at < 30 * 60_000) return this.sigma.value;
    try {
      const { createPhoenixClient } = require("@ellipsis-labs/rise");
      const c = createPhoenixClient({ apiUrl: env.phoenixApiUrl(), rpcUrl: env.mainnetRpc(), exchangeMetadata: { stream: false } });
      const to = Date.now();
      const r = await c.api.candles().getCandlesV2("SOL", { timeframe: "1h", from: to - 7 * 86_400_000, to, limit: 200 });
      const closes = (r.bars ?? []).map((b: any) => Number(b.close));
      if (closes.length < 24) throw new Error(`only ${closes.length} candles`);
      this.sigma = { value: sigmaFromCloses(closes, 3600), at: Date.now(), source: `phoenix ${closes.length}x1h` };
    } catch (e: any) {
      this.sigma = { value: FALLBACK_SIGMA, at: Date.now() - 25 * 60_000, source: `fallback (${e.message})` };
    }
    return this.sigma.value;
  }

  private candleCache: { at: number; rows: Candle[] } = { at: 0, rows: [] };
  /** 15 days of hourly SOL mark-price candles from Phoenix (mainnet, read-only), cached 10 min. */
  async candles(): Promise<Candle[]> {
    if (Date.now() - this.candleCache.at < 10 * 60_000) return this.candleCache.rows;
    const { createPhoenixClient } = require("@ellipsis-labs/rise");
    const c = createPhoenixClient({ apiUrl: env.phoenixApiUrl(), rpcUrl: env.mainnetRpc(), exchangeMetadata: { stream: false } });
    const to = Date.now();
    const r = await c.api.candles().getCandlesV2("SOL", { timeframe: "1h", from: to - 15 * 86_400_000, to, limit: 400 });
    const rows: Candle[] = (r.bars ?? []).map((b: any) => ({
      time: Math.floor(Number(b.time) / 1000),
      open: Number(b.markOpen ?? b.open),
      high: Number(b.markHigh ?? b.high),
      low: Number(b.markLow ?? b.low),
      close: Number(b.markClose ?? b.close),
    }));
    if (rows.length < 48) throw new Error(`only ${rows.length} candles`);
    this.candleCache = { at: Date.now(), rows };
    return rows;
  }

  /** "Would Shield have paid?": the last 7 complete UTC days for a position opened at each day's first price. */
  async replay(a: { side: Side; leverage: number; cover: number }) {
    const candles = await this.candles();
    const r = replay(candles, { ...a, days: 7 });
    const from = r.days.length ? r.days[0].start : 0;
    const to = r.days.length ? r.days[r.days.length - 1].start + 86_400 : 0;
    return { ...a, source: "Phoenix SOL mark price, 1h candles", ...r, candles: candles.filter((c) => c.time >= from && c.time < to) };
  }

  sigmaInfo() {
    return { ...this.sigma };
  }

  fairPrice(spot: number, strike: number, sigma: number, expiryTs: number) {
    return touchProbability(spot, strike, sigma, expiryTs - now());
  }

  expiryFor(window: Window, t = now()): number {
    if (window === "day") return dayExpiry(t);
    if (window === "week") return weekExpiry(t);
    if (!env.demoEnabled()) throw new Error("demo expiries are disabled (ENABLE_DEMO_EXPIRY)");
    return Math.ceil(demoExpiry(t) / DEMO_BUCKET) * DEMO_BUCKET;
  }

  /** Expiries ensure() accepts: the current Day and Week boundaries, or a Demo bucket 5-20 min out. */
  validExpiry(expiryTs: number): Window | null {
    const t = now();
    if (expiryTs === dayExpiry(t)) return "day";
    if (expiryTs === weekExpiry(t)) return "week";
    if (env.demoEnabled() && expiryTs % DEMO_BUCKET === 0 && expiryTs - t >= 300 && expiryTs - t <= 1200) return "demo";
    return null;
  }

  // ---------- market creation ----------

  /** Creates and seeds a market unless it exists. Serialised so two callers never race on SOL/mUSDC. */
  async ensure(a: { direction: Direction; strike: number; expiryTs: number; window: Window; tag: string }) {
    const run = this.creating.then(() => this.ensureNow(a));
    this.creating = run.catch(() => undefined);
    return run;
  }

  private async ensureNow(a: { direction: Direction; strike: number; expiryTs: number; window: Window; tag: string }) {
    const strikeE8 = toE8(a.strike);
    const barrier = this.chain.barrierFor(a.direction, strikeE8, a.expiryTs);
    const pmMarket = this.chain.pmMarketFor(barrier);
    if (await this.chain.conn.getAccountInfo(barrier)) return { created: false, barrier: barrier.toBase58(), pmMarket: pmMarket.toBase58() };
    const bal = await this.chain.balances();
    if (bal.musdc < SEED_USDC + 1) throw new Error(`treasury has ${bal.musdc} mUSDC, needs ${SEED_USDC} to seed`);
    if (bal.authoritySol < 0.05) await this.chain.ensureSetup(TOUCH_GRACE);
    const spot = (await this.latest()).price;
    if (a.direction === "below" ? a.strike >= spot : a.strike <= spot) throw new Error(`strike ${a.strike} is not on the far side of spot ${spot}`);
    const p = this.fairPrice(spot, a.strike, await this.sigmaAnnual(), a.expiryTs);
    const d = new Date(a.expiryTs * 1000);
    const date = `${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
    const name = `SOL${a.direction === "below" ? "<" : ">"}${a.strike} ${a.window === "demo" ? "demo " + d.toISOString().slice(11, 16) : a.window[0].toUpperCase() + date}`;
    // Demo only: seed at no more than 50% so the pool holds enough YES for a useful cover (SPIKES Decisions).
    const bps = a.window === "demo" ? Math.min(initPriceBps(p), DEMO_MAX_INIT_BPS) : initPriceBps(p);
    const r = await this.chain.createAndSeed({ direction: a.direction, strikeE8, expiryTs: a.expiryTs, initialPriceBps: bps, name, seedUsdc: SEED_USDC });
    this.marketsAt = 0;
    log(a.tag, `created ${name} fair=${(p * 100).toFixed(2)}% barrier=${r.barrier.toBase58()} tx=${r.sig}`);
    return { created: true, barrier: r.barrier.toBase58(), pmMarket: r.pmMarket.toBase58(), sig: r.sig };
  }

  // ---------- jobs ----------

  /** Every 15 min: the core ladder exists for the current Day and Week expiries. */
  async ladderJob() {
    const spot = (await this.latest()).price;
    const markets = await this.listMarkets(0);
    let created = 0;
    for (const [window, ladder] of [
      ["day", CORE_LADDER_DAY],
      ["week", CORE_LADDER_WEEK],
    ] as const) {
      const expiryTs = this.expiryFor(window);
      const sameExpiry = markets.filter((m) => m.expiryTs === expiryTs);
      for (const t of missingLadderPoints(sameExpiry, ladderStrikes("SOL", spot, [...ladder.below, ...ladder.above]))) {
        try {
          const r = await this.ensure({ ...t, expiryTs, window, tag: "ladder" });
          if (r.created) created++;
        } catch (e: any) {
          log("ladder", `skip ${t.direction} ${t.strike} ${window}: ${e.message}`);
        }
      }
    }
    this.beat("ladder", true, `spot ${spot} created ${created}`);
  }

  /** Every second: touch any Open market the latest signed price crosses. */
  async watchTick() {
    const p = await this.latest(0);
    const markets = await this.listMarkets(10_000);
    for (const m of markets) {
      if (m.status !== "Open" || this.inFlight.has(m.address)) continue;
      if (p.publishTime < m.openTs || p.publishTime > m.expiryTs) continue;
      const crosses = m.direction === "below" ? p.price <= m.strike : p.price >= m.strike;
      if (!crosses) continue;
      if ((this.failures.get(m.address) ?? 0) >= 3) continue;
      this.inFlight.add(m.address);
      this.chain
        .touch(m.address, p.data)
        .then((sig) => {
          m.status = "Touched";
          log("watcher", `touched ${m.direction} ${m.strike} at ${p.price} (publish ${p.publishTime}) tx=${sig}`);
          this.marketsAt = 0;
        })
        .catch((e) => {
          this.failures.set(m.address, (this.failures.get(m.address) ?? 0) + 1);
          log("watcher", `touch failed ${m.address}: ${String(e.message ?? e).slice(0, 200)}`);
        })
        .finally(() => this.inFlight.delete(m.address));
    }
    this.beat("watcher", true, `price ${p.price} @ ${p.publishTime}`);
  }

  /** Every minute: resolve past-expiry markets, then recycle the treasury's LP position. */
  async resolverJob() {
    const t = now();
    const markets = await this.listMarkets(0);
    let n = 0;
    for (const m of markets) {
      const due = (m.status === "Touched" && t > m.expiryTs) || (m.status === "Open" && t > m.expiryTs + TOUCH_GRACE);
      if (!due) continue;
      try {
        const sig = await this.chain.resolve(m.address, m.pmMarket);
        n++;
        log("resolver", `resolved ${m.direction} ${m.strike} (${m.status === "Touched" ? "YES" : "NO"}) tx=${sig}`);
        const r = await this.chain.recycle(m.pmMarket).catch((e) => `recycle failed: ${String(e.message ?? e).slice(0, 160)}`);
        if (r) log("resolver", `recycle ${m.pmMarket}: ${r}`);
      } catch (e: any) {
        log("resolver", `resolve failed ${m.address}: ${String(e.message ?? e).slice(0, 200)}`);
      }
    }
    if (n) this.marketsAt = 0;
    this.beat("resolver", true, `resolved ${n}`);
  }

  // ---------- quote ----------

  async quote(q: { asset: Asset; side: Side; liq: number; cover: number; window: Window; expiry?: number }) {
    if (q.asset !== "SOL") throw new Error("only SOL is supported");
    const spotP = await this.latest();
    const spot = spotP.price;
    const pick = selectStrike({ asset: q.asset, side: q.side, liq: q.liq, spot, window: q.window });
    if (!pick.ok) return { ok: false as const, reason: pick.reason, spot };
    const expiry = q.expiry ?? this.expiryFor(q.window);
    if (q.expiry !== undefined && this.validExpiry(q.expiry) !== q.window) throw new Error("expiry is not on the grid for this window");
    const sigma = await this.sigmaAnnual();
    const fairPrice = this.fairPrice(spot, pick.strike, sigma, expiry);
    const barrier = this.chain.barrierFor(pick.direction, toE8(pick.strike), expiry);
    const pmMarket = this.chain.pmMarketFor(barrier);
    const base = {
      ok: true as const,
      spot,
      sigma,
      strike: pick.strike,
      direction: pick.direction,
      expiry,
      window: q.window,
      barrierMarket: barrier.toBase58(),
      pmMarket: pmMarket.toBase58(),
      fairPrice,
      cover: q.cover,
    };
    const exists = !!(await this.chain.conn.getAccountInfo(barrier));
    // Price the pool as the swap will see it ~20 s from now: liquidity tapers, so later is worse.
    const pool = exists ? await this.chain.pool(pmMarket.toBase58(), now() + QUOTE_LEAD_SECS) : null;
    if (!pool) return { ...base, exists: false, poolPrice: null, amountIn: null, minOutput: null, premium: null, fee: null };
    const coverRaw = Math.round(q.cover * 1e6);
    const r = quoteBuy({ cover: coverRaw, estimate: this.chain.estimator(pool), reserveYes: pool.reserveYes });
    if (!r.ok) return { ...base, exists: true, poolPrice: pool.price, ok: false as const, reason: r.reason, maxCover: Math.floor(pool.reserveYes * 0.25) / 1e6 };
    return {
      ...base,
      exists: true,
      poolPrice: pool.price,
      // raw 6-decimal units, ready for pm-AMM swap(amountIn, minOutput) and record_shield(cover)
      amountIn: r.amountIn,
      minOutput: r.minOutput,
      coverRaw,
      premium: r.premium / 1e6,
      fee: r.fee / 1e6,
    };
  }

  /** A firm quote for any swap on a live Shield market: buy YES or NO with USDC, or sell them back. `amount` is in whole units of the input. */
  async swapQuote(q: { market: string; direction: SwapDirection; amount: number }) {
    const m = (await this.listMarkets()).find((x) => x.address === q.market);
    if (!m) throw new Error("unknown market");
    if (m.status !== "Open" && m.status !== "Touched") throw new Error("market is resolved");
    if (m.expiryTs <= now() + QUOTE_LEAD_SECS) throw new Error("market is at expiry");
    const pool = await this.chain.pool(m.pmMarket, now() + QUOTE_LEAD_SECS);
    if (!pool || !(pool.lEff > 0)) throw new Error("pool has no liquidity");
    const amountIn = Math.floor(q.amount * 1e6);
    if (!(amountIn > 0)) throw new Error("amount must be positive");
    const side = q.direction === "usdcToYes" || q.direction === "yesToUsdc" ? "yes" : "no";
    let r: { amountIn: number; fee: number; expectedOutput: number; minOutput: number };
    if (q.direction === "usdcToYes" || q.direction === "usdcToNo") {
      const fee = swapFee(amountIn);
      const out = Math.floor(this.chain.buyOutput(pool, amountIn - fee, side));
      r = { amountIn, fee, expectedOutput: out, minOutput: Math.floor(out * (1 - SLIPPAGE)) };
    } else {
      r = quoteSell({ pool, amountIn, side });
    }
    if (!(r.minOutput > 0)) throw new Error("amount is too small for this pool");
    return {
      ok: true as const,
      barrierMarket: m.address,
      pmMarket: m.pmMarket,
      direction: q.direction,
      strike: m.strike,
      expiry: m.expiryTs,
      poolPrice: pool.price,
      ...r,
      // whole-unit figures for display
      input: r.amountIn / 1e6,
      output: r.expectedOutput / 1e6,
      feeUsdc: r.fee / 1e6,
    };
  }

  stepFor(window: Window) {
    return window === "demo" ? DEMO_STRIKE_STEP.SOL : STRIKE_STEP.SOL;
  }
}
