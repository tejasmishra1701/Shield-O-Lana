// Keeper jobs (SPEC Section 7): ladder, watcher, resolver, plus the quote/ensure logic behind the API.
import {
  ASSETS,
  Asset,
  CORE_LADDER_DAY,
  CORE_LADDER_WEEK,
  MINOR_LADDER_DAY,
  MINOR_LADDER_WEEK,
  DEMO_STRIKE_STEP,
  Direction,
  REBALANCE_BUDGET,
  clipPays,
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
  rebalanceClip,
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
  VAULT_MIN_DEPLOY,
  openSeriesExpiry,
  seriesTimes,
  splitDeploy,
} from "@shield/sdk";
import { PublicKey } from "@solana/web3.js";
import { BarrierView, Chain, LatestPrice } from "./chain.js";
import { HourlyBudget } from "./budget.js";
import { missingLadderPoints } from "./ladder.js";
import { Bar, candidateBars, crosses, probeTimes } from "./proof.js";
import { env, require } from "./env.js";

const now = () => Math.floor(Date.now() / 1000);
const log = (job: string, msg: string) => console.log(`${new Date().toISOString()} [${job}] ${msg}`);
const DEMO_BUCKET = 300;
const FALLBACK_SIGMA = 0.8;
const DEMO_MAX_INIT_BPS = 5000;
const QUOTE_LEAD_SECS = 20;
/** Phoenix trades a little off the Pyth price, so candles within this of the strike are worth checking. */
const PROOF_TOLERANCE = 0.0015;
const PROOF_MAX_PROBES = 20;
/** While a user holds a proof to sign, the watcher leaves that market alone rather than pay for a duplicate. */
const PROOF_HOLD_SECS = 25;
/** The rebalancer leaves markets this close to expiry alone: the fair price moves too fast to chase. */
const REBALANCE_MIN_LEFT_SECS = 3600;
/** Across all markets, per hour (USDC). */
const REBALANCE_TOTAL_BUDGET = 30;
/** The rebalancer never takes the treasury below what the next ladder needs. */
const REBALANCE_TREASURY_FLOOR = 2 * SEED_USDC + 20;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Keeper {
  readonly chain = new Chain();
  readonly heartbeats: Record<string, { at: number; ok: boolean; note?: string }> = {};
  private markets: BarrierView[] = [];
  private marketsAt = 0;
  private sigmas = new Map<Asset, { value: number; at: number; source: string }>();
  private spots = new Map<Asset, LatestPrice>();
  private inFlight = new Set<string>();
  private failures = new Map<string, number>();
  private creating: Promise<unknown> = Promise.resolve();
  private proofHold = new Map<string, number>();
  private backfilled = new Set<string>();
  private rebalanceBudget = new HourlyBudget(REBALANCE_BUDGET, REBALANCE_TOTAL_BUDGET);

  constructor() {
    // The caps live in memory. A restart must not hand the rebalancer a fresh hour, so the hour it starts in counts as spent.
    this.rebalanceBudget.spend("restart", REBALANCE_TOTAL_BUDGET, now());
  }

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

  async latest(asset: Asset = "SOL", maxAgeMs = 3_000): Promise<LatestPrice> {
    let p = this.spots.get(asset);
    if (!p || Date.now() - p.publishTime * 1000 > maxAgeMs) {
      p = await this.chain.latestPrice(asset);
      this.spots.set(asset, p);
    }
    return p;
  }

  private tick: { at: number; all: Record<Asset, { price: number; publishTime: number }> } | null = null;
  /** Every asset's latest price from one Hermes request; the watcher refreshes it each second. */
  async spotsNow(maxAgeMs = 5_000) {
    if (!this.tick || Date.now() - this.tick.at > maxAgeMs) this.tick = { at: Date.now(), all: await this.chain.latestAll() };
    return this.tick.all;
  }

  private phoenix() {
    const { createPhoenixClient } = require("@ellipsis-labs/rise");
    return createPhoenixClient({ apiUrl: env.phoenixApiUrl(), rpcUrl: env.mainnetRpc(), exchangeMetadata: { stream: false } });
  }

  /** Realised 1h vol over 7 days from Phoenix candles (mainnet, read-only), cached 30 min. */
  async sigmaAnnual(asset: Asset = "SOL"): Promise<number> {
    const cached = this.sigmas.get(asset);
    if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
    let next: { value: number; at: number; source: string };
    try {
      const to = Date.now();
      const r = await this.phoenix().api.candles().getCandlesV2(asset, { timeframe: "1h", from: to - 7 * 86_400_000, to, limit: 200 });
      const closes = (r.bars ?? []).map((b: any) => Number(b.close));
      if (closes.length < 24) throw new Error(`only ${closes.length} candles`);
      next = { value: sigmaFromCloses(closes, 3600), at: Date.now(), source: `phoenix ${closes.length}x1h` };
    } catch (e: any) {
      next = { value: FALLBACK_SIGMA, at: Date.now() - 25 * 60_000, source: `fallback (${e.message})` };
    }
    this.sigmas.set(asset, next);
    return next.value;
  }

  private candleCache = new Map<Asset, { at: number; rows: Candle[] }>();
  /** 15 days of hourly mark-price candles from Phoenix (mainnet, read-only), cached 10 min. */
  async candles(asset: Asset = "SOL"): Promise<Candle[]> {
    const cached = this.candleCache.get(asset);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.rows;
    const to = Date.now();
    const r = await this.phoenix().api.candles().getCandlesV2(asset, { timeframe: "1h", from: to - 15 * 86_400_000, to, limit: 400 });
    const rows: Candle[] = (r.bars ?? []).map((b: any) => ({
      time: Math.floor(Number(b.time) / 1000),
      open: Number(b.markOpen ?? b.open),
      high: Number(b.markHigh ?? b.high),
      low: Number(b.markLow ?? b.low),
      close: Number(b.markClose ?? b.close),
    }));
    if (rows.length < 48) throw new Error(`only ${rows.length} candles`);
    this.candleCache.set(asset, { at: Date.now(), rows });
    return rows;
  }

  /** "Would Shield have paid?": the last 7 complete UTC days for a position opened at each day's first price. */
  async replay(a: { side: Side; leverage: number; cover: number; asset?: Asset }) {
    const asset = a.asset ?? "SOL";
    const candles = await this.candles(asset);
    const r = replay(candles, { ...a, days: 7 });
    const from = r.days.length ? r.days[0].start : 0;
    const to = r.days.length ? r.days[r.days.length - 1].start + 86_400 : 0;
    return { ...a, asset, source: `Phoenix ${asset} mark price, 1h candles`, ...r, candles: candles.filter((c) => c.time >= from && c.time < to) };
  }

  sigmaInfo() {
    return { ...(this.sigmas.get("SOL") ?? { value: FALLBACK_SIGMA, at: 0, source: "fallback" }), byAsset: Object.fromEntries(this.sigmas) };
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
  async ensure(a: { asset?: Asset; direction: Direction; strike: number; expiryTs: number; window: Window; tag: string }) {
    const run = this.creating.then(() => this.ensureNow(a));
    this.creating = run.catch(() => undefined);
    return run;
  }

  private async ensureNow(a: { asset?: Asset; direction: Direction; strike: number; expiryTs: number; window: Window; tag: string }) {
    const asset = a.asset ?? "SOL";
    const strikeE8 = toE8(a.strike);
    const barrier = this.chain.barrierFor(a.direction, strikeE8, a.expiryTs, asset);
    const pmMarket = this.chain.pmMarketFor(barrier);
    if (await this.chain.conn.getAccountInfo(barrier)) return { created: false, barrier: barrier.toBase58(), pmMarket: pmMarket.toBase58() };
    const bal = await this.chain.balances();
    if (bal.musdc < SEED_USDC + 1) throw new Error(`treasury has ${bal.musdc} mUSDC, needs ${SEED_USDC} to seed`);
    if (bal.authoritySol < 0.05) await this.chain.ensureSetup(TOUCH_GRACE);
    const spot = (await this.latest(asset)).price;
    if (a.direction === "below" ? a.strike >= spot : a.strike <= spot) throw new Error(`strike ${a.strike} is not on the far side of spot ${spot}`);
    const p = this.fairPrice(spot, a.strike, await this.sigmaAnnual(asset), a.expiryTs);
    const d = new Date(a.expiryTs * 1000);
    const date = `${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
    const name = `${asset}${a.direction === "below" ? "<" : ">"}${a.strike} ${a.window === "demo" ? "demo " + d.toISOString().slice(11, 16) : a.window[0].toUpperCase() + date}`;
    // Demo only: seed at no more than 50% so the pool holds enough YES for a useful cover (SPIKES Decisions).
    const bps = a.window === "demo" ? Math.min(initPriceBps(p), DEMO_MAX_INIT_BPS) : initPriceBps(p);
    const r = await this.chain.createAndSeed({ direction: a.direction, strikeE8, expiryTs: a.expiryTs, initialPriceBps: bps, name, seedUsdc: SEED_USDC, asset });
    this.marketsAt = 0;
    log(a.tag, `created ${name} fair=${(p * 100).toFixed(2)}% barrier=${r.barrier.toBase58()} tx=${r.sig}`);
    return { created: true, barrier: r.barrier.toBase58(), pmMarket: r.pmMarket.toBase58(), sig: r.sig };
  }

  // ---------- jobs ----------

  /** Every 15 min: the core ladder exists for the current Day and Week expiries. */
  async ladderJob() {
    const markets = await this.listMarkets(0);
    let created = 0;
    const notes: string[] = [];
    for (const asset of ASSETS) {
      const spot = (await this.latest(asset)).price;
      notes.push(`${asset} ${spot}`);
      const ladders = asset === "SOL" ? ([["day", CORE_LADDER_DAY], ["week", CORE_LADDER_WEEK]] as const) : ([["day", MINOR_LADDER_DAY], ["week", MINOR_LADDER_WEEK]] as const);
      for (const [window, ladder] of ladders) {
        const expiryTs = this.expiryFor(window);
        const sameExpiry = markets.filter((m) => m.asset === asset && m.expiryTs === expiryTs);
        for (const t of missingLadderPoints(sameExpiry, ladderStrikes(asset, spot, [...ladder.below, ...ladder.above]))) {
          try {
            const r = await this.ensure({ ...t, asset, expiryTs, window, tag: "ladder" });
            if (r.created) created++;
          } catch (e: any) {
            log("ladder", `skip ${asset} ${t.direction} ${t.strike} ${window}: ${e.message}`);
          }
        }
      }
    }
    this.beat("ladder", true, `spot ${notes.join(", ")}; created ${created}`);
  }

  /** Every second: touch any Open market the latest signed price crosses. */
  async watchTick() {
    const all = await this.spotsNow(0);
    const markets = await this.listMarkets(10_000);
    for (const m of markets) {
      const p = all[m.asset];
      if (!p || m.status !== "Open" || this.inFlight.has(m.address)) continue;
      if ((this.proofHold.get(m.address) ?? 0) > now()) continue;
      if (p.publishTime < m.openTs || p.publishTime > m.expiryTs) continue;
      if (!crosses(m.direction, m.strike, p.price)) continue;
      if ((this.failures.get(m.address) ?? 0) >= 3) continue;
      this.inFlight.add(m.address);
      // The tick's update covers every feed; the touch posts this asset's own update for the same moment.
      this.chain
        .priceAt(p.publishTime, m.asset)
        .then((signed) => {
          if (signed.publishTime < m.openTs || signed.publishTime > m.expiryTs || !crosses(m.direction, m.strike, signed.price)) throw new Error(`signed price ${signed.price} no longer crosses`);
          return this.chain.touch(m.address, signed.data, m.asset).then((sig) => {
            m.status = "Touched";
            void this.autoClaimJob([m]);
            log("watcher", `touched ${m.asset} ${m.direction} ${m.strike} at ${signed.price} (publish ${signed.publishTime}) tx=${sig}`);
            this.marketsAt = 0;
          });
        })
        .catch((e) => {
          this.failures.set(m.address, (this.failures.get(m.address) ?? 0) + 1);
          log("watcher", `touch failed ${m.address}: ${String(e.message ?? e).slice(0, 200)}`);
        })
        .finally(() => this.inFlight.delete(m.address));
    }
    const sol = all.SOL;
    this.beat("watcher", true, `price ${sol?.price} @ ${sol?.publishTime}`);
  }

  // ---------- late proofs ----------

  private async bars(asset: Asset, timeframe: "1m" | "1h", from: number, to: number): Promise<Bar[]> {
    const r = await this.phoenix().api.candles().getCandlesV2(asset, { timeframe, from: from * 1000, to: to * 1000, limit: 2000 });
    // Lows and highs of both the traded and the mark price: either may be nearer the oracle.
    return (r.bars ?? []).map((b: any) => ({
      time: Math.floor(Number(b.time) / 1000),
      low: Math.min(Number(b.low), Number(b.markLow ?? b.low)),
      high: Math.max(Number(b.high), Number(b.markHigh ?? b.high)),
    }));
  }

  /** A signed Pyth price inside the market's window that reaches its strike, if one can be found. */
  async findProof(m: Pick<BarrierView, "direction" | "strike" | "openTs" | "expiryTs"> & { asset?: Asset }) {
    const asset = m.asset ?? "SOL";
    const from = m.openTs;
    const to = Math.min(now(), m.expiryTs);
    const ok = (p: LatestPrice) => p.publishTime >= from && p.publishTime <= m.expiryTs && crosses(m.direction, m.strike, p.price);
    const latest = await this.latest(asset, 0);
    if (ok(latest)) return { found: true as const, price: latest.price, publishTime: latest.publishTime, data: latest.data, probes: 0 };

    // Narrow down with candles: hours first when the window is long, then minutes.
    let spans: [number, number][] = [[from, to]];
    if (to - from > 20 * 3600) {
      const hours = candidateBars(await this.bars(asset, "1h", from, to), m.direction, m.strike, { from, to, period: 3600, tolerance: PROOF_TOLERANCE, max: 3 });
      spans = hours.map((h) => [Math.max(from, h), Math.min(to, h + 3600)]);
    }
    const minutes: Bar[] = [];
    for (const [a, b] of spans) minutes.push(...(await this.bars(asset, "1m", a, b)));
    const picks = candidateBars(minutes, m.direction, m.strike, { from, to, period: 60, tolerance: PROOF_TOLERANCE, max: 6 });

    // Probe Hermes one timestamp at a time, deepest minute first: the free key is rate limited and the watcher shares it.
    const times = picks.flatMap((minute) => probeTimes(minute, { from, to, period: 60, step: 6 })).slice(0, PROOF_MAX_PROBES);
    let probes = 0;
    let misses = 0;
    let closest: number | null = null;
    for (const t of times) {
      const p = await this.chain.priceAt(t, asset).catch(() => null);
      probes++;
      await sleep(300);
      if (!p) {
        if (++misses >= 3) break;
        continue;
      }
      misses = 0;
      if (ok(p)) return { found: true as const, price: p.price, publishTime: p.publishTime, data: p.data, probes };
      if (p.publishTime >= from && p.publishTime <= m.expiryTs && (closest == null || Math.abs(p.price - m.strike) < Math.abs(closest - m.strike))) closest = p.price;
    }
    return { found: false as const, probes, closest };
  }

  /** "Prove a touch": finds the proof and returns the transactions for `owner` to sign and send. */
  async proveFor(market: string, owner: string) {
    const m = (await this.listMarkets(0)).find((x) => x.address === market);
    if (!m) throw new Error("unknown market");
    if (m.status !== "Open") return { found: false as const, reason: m.status === "Touched" || m.touchPrice != null ? "already_touched" : "resolved", strike: m.strike };
    if (now() > m.expiryTs + TOUCH_GRACE) return { found: false as const, reason: "grace_over", strike: m.strike };
    // One hold per market, taken before the search so the watcher does not race the user's own proof.
    const first = !this.proofHold.has(m.address);
    if (first) this.proofHold.set(m.address, now() + PROOF_HOLD_SECS);
    try {
      const r = await this.findProof(m);
      if (!r.found) {
        if (first) this.proofHold.delete(m.address);
        return { found: false as const, reason: "no_price", strike: m.strike, probes: r.probes, closest: r.closest };
      }
      const txs = await this.chain.touchTxsFor(new PublicKey(owner), m.address, r.data, m.asset);
      if (first) this.proofHold.set(m.address, now() + PROOF_HOLD_SECS);
      return { found: true as const, strike: m.strike, direction: m.direction, price: r.price, publishTime: r.publishTime, txs };
    } catch (e) {
      if (first) this.proofHold.delete(m.address);
      throw e;
    } finally {
      this.marketsAt = 0;
    }
  }

  /** During the grace period, look once for a touch the watcher missed (a wick between polls, or downtime). */
  private async backfill(markets: BarrierView[], t: number) {
    for (const m of markets) {
      if (m.status !== "Open" || t <= m.expiryTs || t > m.expiryTs + TOUCH_GRACE || this.backfilled.has(m.address)) continue;
      this.backfilled.add(m.address);
      try {
        const r = await this.findProof(m);
        if (!r.found) {
          log("backfill", `${m.direction} ${m.strike}: no touch found (${r.probes} probes, closest ${r.closest ?? "n/a"})`);
          continue;
        }
        const sig = await this.chain.touch(m.address, r.data, m.asset);
        m.status = "Touched";
        log("backfill", `touched ${m.direction} ${m.strike} at ${r.price} (publish ${r.publishTime}) tx=${sig}`);
      } catch (e: any) {
        log("backfill", `${m.address} failed: ${String(e.message ?? e).slice(0, 200)}`);
      }
    }
  }

  /** Every minute: resolve past-expiry markets, then recycle the treasury's LP position. */
  async resolverJob() {
    const t = now();
    const markets = await this.listMarkets(0);
    await this.backfill(markets, t);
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
    await this.autoClaimJob(n ? await this.listMarkets(0) : markets);
  }

  // ---------- cover paid as margin ----------

  private autoClaimDone = new Set<string>();

  /**
   * Shields whose owner delegated the payout are paid into their margin account as soon as the market is
   * touched, without the owner signing anything. Runs right after a touch and again every minute.
   */
  async autoClaimJob(markets: BarrierView[]) {
    const t = now();
    let paid = 0;
    for (const m of markets) {
      const touched = m.status === "Touched";
      // A resolved market is only revisited for a while: by then every delegated shield has been paid.
      if (!touched && !(m.status === "ResolvedYes" && t - m.expiryTs < 6 * 3600)) continue;
      if (m.shieldCount === 0 || this.autoClaimDone.has(m.address)) continue;
      try {
        const list = await this.chain.autoClaimable(m.address, m.pmMarket);
        let waiting = 0;
        for (const c of list) {
          const sig = await this.chain.autoClaim(c, m.address, m.pmMarket, touched);
          if (!sig) {
            waiting++;
            continue;
          }
          paid++;
          log("margin", `paid ${Number(c.cover) / 1e6} to ${c.owner.toBase58()} for ${m.asset} ${m.direction} ${m.strike} tx=${sig}`);
        }
        if (!waiting && !touched) this.autoClaimDone.add(m.address);
      } catch (e: any) {
        log("margin", `auto-claim failed ${m.address}: ${String(e.message ?? e).slice(0, 200)}`);
      }
    }
    this.beat("margin", true, `paid ${paid}`);
  }

  // ---------- underwriting vault ----------

  /**
   * Every minute. One series per Day expiry: keep the next one open for deposits; once a series closes,
   * spread its idle capital evenly over that day's open pools; bring capital home from resolved pools;
   * settle when all of it is back.
   */
  async vaultJob() {
    const t = now();
    const vaults = await this.chain.vaults();
    const notes: string[] = [];
    const open = seriesTimes(openSeriesExpiry(t));
    if (!vaults.some((v) => v.id === open.id)) {
      const sig = await this.chain.vaultCreate(open.id, open.closeTs, open.settleTs);
      log("vault", `opened series ${open.id} (deposits close ${new Date(open.closeTs * 1000).toISOString()}) tx=${sig}`);
      notes.push(`opened ${open.id}`);
    }
    const markets = await this.listMarkets(30_000);
    const byAddress = new Map(markets.map((m) => [m.address, m]));
    for (const v of vaults) {
      if (v.settled || !v.pinned) continue;
      try {
        if (t >= v.closeTs && t < v.settleTs && v.idle >= VAULT_MIN_DEPLOY) {
          // Pools of this series' own expiry, with enough life left to be worth underwriting.
          const pools = markets.filter((m) => m.status === "Open" && m.expiryTs === v.id && m.expiryTs - t > 3600);
          const parts = splitDeploy(v.idle, pools.length);
          for (let i = 0; i < parts.length; i++) {
            const sig = await this.chain.vaultDeploy(v.id, pools[i], parts[i]);
            log("vault", `series ${v.id}: ${Number(parts[i]) / 1e6} into ${pools[i].asset} ${pools[i].direction} ${pools[i].strike} tx=${sig}`);
          }
          if (parts.length) notes.push(`deployed ${Number(v.idle) / 1e6} over ${parts.length}`);
        }
        if (v.openAllocations > 0) {
          for (const a of await this.chain.vaultAllocations(v.id)) {
            const m = byAddress.get(a.barrier);
            if (!m || !m.status.startsWith("Resolved")) continue;
            const sig = await this.chain.vaultUnwind(v.id, m);
            v.openAllocations--;
            log("vault", `series ${v.id}: unwound ${m.asset} ${m.direction} ${m.strike} (${m.status}) tx=${sig}`);
          }
        }
        if (v.totalDeployed > 0n && v.openAllocations === 0 && t >= v.settleTs) {
          const sig = await this.chain.vaultSettle(v.id);
          log("vault", `series ${v.id}: settled tx=${sig}`);
          notes.push(`settled ${v.id}`);
        }
      } catch (e: any) {
        log("vault", `series ${v.id} failed: ${String(e.message ?? e).slice(0, 200)}`);
        notes.push(`series ${v.id} error`);
      }
    }
    this.beat("vault", true, notes.join("; ") || `${vaults.filter((v) => !v.settled).length} live`);
  }

  // ---------- rebalancer ----------

  /**
   * Every 5 minutes: where a pool's price has left the band around fair, buy the cheap side to bring it back.
   * The treasury is the pool's liquidity provider, so the fee comes back to it and the tokens pay out at resolution.
   */
  async rebalancerJob() {
    const t = now();
    const [markets, bal] = await Promise.all([this.listMarkets(), this.chain.balances()]);
    let room = bal.musdc - REBALANCE_TREASURY_FLOOR;
    let trades = 0;
    let spent = 0;
    for (const m of markets) {
      if (m.status !== "Open" || m.expiryTs - t < REBALANCE_MIN_LEFT_SECS) continue;
      const budget = Math.min(this.rebalanceBudget.left(m.address, t), room);
      if (budget <= 0) continue;
      const pool = await this.chain.pool(m.pmMarket, t + QUOTE_LEAD_SECS);
      if (!pool || !(pool.lEff > 0)) continue;
      const fair = this.fairPrice((await this.latest(m.asset, 30_000)).price, m.strike, await this.sigmaAnnual(m.asset), m.expiryTs);
      const clip = rebalanceClip({ pool, poolPrice: pool.price, fair, budget: Math.floor(budget * 1e6) });
      if (!clip) continue;
      const out = Math.floor(this.chain.buyOutput(pool, clip.usdc - swapFee(clip.usdc), clip.side));
      const minOutput = Math.floor(out * (1 - SLIPPAGE));
      // At the extremes the 2% fee is larger than the gap: leave those pools alone.
      if (!(minOutput > 0) || !clipPays({ side: clip.side, usdc: clip.usdc, out: minOutput, fair })) continue;
      try {
        const sig = await this.chain.swap(m.pmMarket, clip.side === "yes" ? "usdcToYes" : "usdcToNo", clip.usdc, minOutput);
        const usdc = clip.usdc / 1e6;
        this.rebalanceBudget.spend(m.address, usdc, t);
        room -= usdc;
        spent += usdc;
        trades++;
        log("rebalancer", `${m.asset} ${m.direction} ${m.strike}: pool ${(pool.price * 100).toFixed(1)}% fair ${(fair * 100).toFixed(1)}%, bought ${clip.side.toUpperCase()} for ${usdc.toFixed(2)} tx=${sig}`);
      } catch (e: any) {
        log("rebalancer", `swap failed ${m.direction} ${m.strike}: ${String(e.message ?? e).slice(0, 200)}`);
      }
    }
    this.beat("rebalancer", true, `trades ${trades}, spent ${spent.toFixed(2)}`);
  }

  // ---------- quote ----------

  async quote(q: { asset: Asset; side: Side; liq: number; cover: number; window: Window; expiry?: number }) {
    if (!ASSETS.includes(q.asset)) throw new Error("asset must be SOL, BTC or ETH");
    const spotP = await this.latest(q.asset);
    const spot = spotP.price;
    const pick = selectStrike({ asset: q.asset, side: q.side, liq: q.liq, spot, window: q.window });
    if (!pick.ok) return { ok: false as const, reason: pick.reason, spot };
    const expiry = q.expiry ?? this.expiryFor(q.window);
    if (q.expiry !== undefined && this.validExpiry(q.expiry) !== q.window) throw new Error("expiry is not on the grid for this window");
    const sigma = await this.sigmaAnnual(q.asset);
    const fairPrice = this.fairPrice(spot, pick.strike, sigma, expiry);
    const barrier = this.chain.barrierFor(pick.direction, toE8(pick.strike), expiry, q.asset);
    const pmMarket = this.chain.pmMarketFor(barrier);
    const base = {
      ok: true as const,
      asset: q.asset,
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

  stepFor(window: Window, asset: Asset = "SOL") {
    return window === "demo" ? DEMO_STRIKE_STEP[asset] : STRIKE_STEP[asset];
  }
}
