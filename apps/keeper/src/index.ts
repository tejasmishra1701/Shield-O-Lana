import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { PublicKey } from "@solana/web3.js";
import { ASSETS, Asset, Direction, Side, TOUCH_GRACE, Window } from "@shield/sdk";
import { Keeper } from "./keeper.js";
import { env } from "./env.js";
import { fetchPositions } from "./phoenix.js";
import { Indexer } from "./stats.js";

const keeper = new Keeper();
const indexer = new Indexer(keeper.chain);
const TREASURY_DRIP_USDC = 20;
const TREASURY_FLOOR_USDC = 100;
const SOL_DRIP = 0.02;
const PM_AMM_FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const TREASURY_REFILL_BELOW_USDC = 500;
const app = new Hono();
const startedAt = Date.now();
const json = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

// ---------- jobs ----------

function every(name: string, ms: number, fn: () => Promise<void>) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (e: any) {
      keeper.beat(name, false, String(e?.message ?? e).slice(0, 200));
      console.error(`[${name}]`, e?.message ?? e);
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(tick, ms);
}

// ---------- HTTP ----------

app.get("/health", async (c) =>
  c.json({
    ok: true,
    demo: env.demoEnabled(),
    uptimeSecs: Math.round((Date.now() - startedAt) / 1000),
    jobs: keeper.heartbeats,
    sigma: keeper.sigmaInfo(),
    balances: await keeper.chain.balances().catch((e) => ({ error: e.message })),
  }),
);

app.get("/markets", async (c) => {
  const markets = await keeper.listMarkets();
  const all = await keeper.spotsNow();
  const spots = {} as Record<Asset, number>;
  const sigmas = {} as Record<Asset, number>;
  await Promise.all(
    ASSETS.map(async (a) => {
      spots[a] = all[a].price;
      sigmas[a] = await keeper.sigmaAnnual(a);
    }),
  );
  const publishTime = all.SOL.publishTime;
  const rows = await Promise.all(
    markets.map(async (m) => {
      const live = m.status === "Open" || m.status === "Touched";
      const pool = live ? await keeper.chain.pool(m.pmMarket).catch(() => null) : null;
      return {
        ...m,
        poolPrice: pool?.price ?? null,
        fairPrice: m.status === "Open" ? keeper.fairPrice(spots[m.asset], m.strike, sigmas[m.asset], m.expiryTs) : m.status === "Touched" ? 1 : null,
        reserveYes: pool ? pool.reserveYes / 1e6 : null,
        reserveNo: pool ? pool.reserveNo / 1e6 : null,
        tradable: live && pool != null && pool.lEff > 0 && m.expiryTs > Date.now() / 1000 + 20,
      };
    }),
  );
  rows.sort((a, b) => ASSETS.indexOf(a.asset) - ASSETS.indexOf(b.asset) || a.expiryTs - b.expiryTs || a.strike - b.strike);
  return c.json(json({ spot: spots.SOL, publishTime, sigma: sigmas.SOL, spots, sigmas, markets: rows }));
});

app.get("/quote", async (c) => {
  const q = c.req.query();
  const side = q.side as Side;
  const window = (q.window ?? "day") as Window;
  if (!["long", "short"].includes(side) || !["day", "week", "demo"].includes(window)) return c.json({ error: "side must be long|short, window day|week|demo" }, 400);
  const liq = Number(q.liq);
  const cover = Number(q.cover);
  if (!(liq > 0) || !(cover > 0)) return c.json({ error: "liq and cover must be positive numbers" }, 400);
  try {
    const r = await keeper.quote({ asset: (q.asset ?? "SOL") as any, side, liq, cover, window, expiry: q.expiry ? Number(q.expiry) : undefined });
    return c.json(json(r));
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

app.get("/swap-quote", async (c) => {
  const q = c.req.query();
  const direction = q.direction as any;
  if (!["usdcToYes", "usdcToNo", "yesToUsdc", "noToUsdc"].includes(direction)) return c.json({ error: "direction must be usdcToYes|usdcToNo|yesToUsdc|noToUsdc" }, 400);
  try {
    return c.json(json(await keeper.swapQuote({ market: String(q.market ?? ""), direction, amount: Number(q.amount) })));
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

app.get("/stats", (c) => c.json(indexer.summary()));

app.post("/instant-claim", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  let owner: string, shield: string;
  try {
    owner = new PublicKey(b.owner).toBase58();
    shield = new PublicKey(b.shield).toBase58();
  } catch {
    return c.json({ error: "owner and shield must be base58 public keys" }, 400);
  }
  try {
    return c.json(await keeper.chain.instantClaimTx(owner, shield));
  } catch (e: any) {
    return c.json({ error: String(e?.message ?? e).slice(0, 200) }, 400);
  }
});

const proveHits = new Map<string, number[]>();
app.post("/prove", async (c) => {
  const ip = c.req.header("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const hits = (proveHits.get(ip) ?? []).filter((t) => Date.now() - t < 600_000);
  if (hits.length >= 10) return c.json({ error: "rate limited: 10 proof searches per 10 minutes" }, 429);
  hits.push(Date.now());
  proveHits.set(ip, hits);
  const b = await c.req.json().catch(() => ({}));
  let owner: string, market: string;
  try {
    owner = new PublicKey(b.owner).toBase58();
    market = new PublicKey(b.market).toBase58();
  } catch {
    return c.json({ error: "owner and market must be base58 public keys" }, 400);
  }
  try {
    return c.json(await keeper.proveFor(market, owner));
  } catch (e: any) {
    return c.json({ error: String(e?.message ?? e).slice(0, 200) }, 400);
  }
});

app.get("/replay", async (c) => {
  const side = c.req.query("side") as Side;
  const leverage = Number(c.req.query("leverage"));
  const cover = Number(c.req.query("cover") ?? 100);
  if (!["long", "short"].includes(side)) return c.json({ error: "side must be long or short" }, 400);
  if (!(leverage >= 2 && leverage <= 100)) return c.json({ error: "leverage must be between 2 and 100" }, 400);
  if (!(cover > 0 && cover <= 1_000_000)) return c.json({ error: "cover must be positive" }, 400);
  try {
    return c.json(json(await keeper.replay({ side, leverage, cover, asset: ASSETS.includes(c.req.query("asset") as Asset) ? (c.req.query("asset") as Asset) : "SOL" })));
  } catch (e: any) {
    return c.json({ error: String(e?.message ?? e).slice(0, 200) }, 502);
  }
});

app.get("/positions", async (c) => {
  let wallet: string;
  try {
    wallet = new PublicKey(c.req.query("wallet") ?? "").toBase58();
  } catch {
    return c.json({ error: "wallet must be a base58 public key" }, 400);
  }
  try {
    return c.json({ wallet, positions: await fetchPositions(wallet) });
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    // A wallet that never traded on Phoenix has no trader account.
    if (/404|not found/i.test(msg)) return c.json({ wallet, positions: [] });
    return c.json({ error: msg.slice(0, 200) }, 502);
  }
});

const ensureHits = new Map<string, number[]>();
app.post("/markets/ensure", async (c) => {
  const ip = c.req.header("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const hits = (ensureHits.get(ip) ?? []).filter((t) => Date.now() - t < 3_600_000);
  if (hits.length >= 6) return c.json({ error: "rate limited: 6 market creations per hour" }, 429);
  const b = await c.req.json().catch(() => ({}));
  const direction = b.direction as Direction;
  const strike = Number(b.strike);
  const expiryTs = Number(b.expiry);
  if (!["below", "above"].includes(direction) || !(strike > 0)) return c.json({ error: "direction below|above and a positive strike are required" }, 400);
  const window = keeper.validExpiry(expiryTs);
  if (!window) return c.json({ error: "expiry is not a current Day, Week or Demo boundary" }, 400);
  const asset = (b.asset ?? "SOL") as Asset;
  if (!ASSETS.includes(asset)) return c.json({ error: "asset must be SOL, BTC or ETH" }, 400);
  const step = keeper.stepFor(window, asset);
  if (Math.abs(Math.round(strike / step) * step - strike) > 1e-9) return c.json({ error: `strike must be a multiple of ${step}` }, 400);
  try {
    hits.push(Date.now());
    ensureHits.set(ip, hits);
    return c.json(await keeper.ensure({ asset, direction, strike, expiryTs, window, tag: "ensure" }));
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
});

const faucetHits = new Map<string, number>();
app.post("/faucet", async (c) => {
  const b = await c.req.json().catch(() => ({}));
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(b.wallet);
  } catch {
    return c.json({ error: "wallet must be a base58 public key" }, 400);
  }
  const key = wallet.toBase58();
  if (Date.now() - (faucetHits.get(key) ?? 0) < 3_600_000) return c.json({ error: "this wallet was funded in the last hour" }, 429);
  faucetHits.set(key, Date.now());
  const out: Record<string, unknown> = {};
  // mUSDC: the pm-AMM faucet first; when it is capped, a small drip from the treasury.
  const r = await fetch(PM_AMM_FAUCET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: key }),
  }).catch(() => null);
  const body: any = r ? await r.json().catch(() => ({})) : {};
  if (r?.ok && !body.error) out.musdc = { source: "pm-amm faucet", ...body };
  else {
    try {
      out.musdc = { source: "treasury", amount: TREASURY_DRIP_USDC, sig: await keeper.chain.sendUsdc(wallet, TREASURY_DRIP_USDC, TREASURY_FLOOR_USDC) };
    } catch (e: any) {
      out.musdc = { error: `pm-AMM faucet: ${body.error ?? r?.status}; treasury: ${e.message}` };
    }
  }
  // SOL for fees and account rent.
  try {
    out.sol = { amount: SOL_DRIP, sig: await keeper.chain.sendSolIfLow(wallet, SOL_DRIP) };
  } catch (e: any) {
    out.sol = { error: e.message };
  }
  return c.json(out);
});

// ---------- start ----------

async function main() {
  if (env.jobsEnabled()) await keeper.chain.ensureSetup(TOUCH_GRACE);
  serve({ fetch: app.fetch, port: env.port() });
  console.log(`keeper ${keeper.chain.keeper.publicKey.toBase58()} listening on :${env.port()} (demo ${env.demoEnabled() ? "on" : "off"})`);
  if (!env.jobsEnabled()) return console.log("jobs are off (KEEPER_JOBS=off): API only");
  every("watcher", 1_000, () => keeper.watchTick());
  every("resolver", 60_000, () => keeper.resolverJob());
  every("ladder", 15 * 60_000, () => keeper.ladderJob());
  every("vault", 60_000, () => keeper.vaultJob());
  every("rebalancer", 5 * 60_000, () => keeper.rebalancerJob());
  // The treasury refills itself from the pm-AMM devnet faucet (1,000 mUSDC per wallet per hour) when it runs low.
  every("treasury", 5 * 60_000, async () => {
    const bal = await keeper.chain.balances();
    if (bal.musdc >= TREASURY_REFILL_BELOW_USDC) return keeper.beat("treasury", true, `holds ${bal.musdc.toFixed(2)}`);
    const r = await fetch(PM_AMM_FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: keeper.chain.keeper.publicKey.toBase58() }) });
    const body: any = await r.json().catch(() => ({}));
    keeper.beat("treasury", r.ok && !body.error, r.ok && !body.error ? `holds ${bal.musdc.toFixed(2)}, claimed ${body.amount}` : `holds ${bal.musdc.toFixed(2)}, faucet: ${body.error ?? r.status}`);
  });
  every("indexer", 90_000, async () => keeper.beat("indexer", true, await indexer.run(await keeper.listMarkets())));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
