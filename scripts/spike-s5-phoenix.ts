/**
 * Spike S5: Phoenix read path (mainnet, read-only — never sends a transaction).
 *
 * Usage:
 *   pnpm --filter @shield/scripts exec tsx spike-s5-phoenix.ts <WALLET_PUBKEY> [SYMBOL]
 *
 * For every subaccount (0 = cross, 1+ = isolated) that holds a position, prints
 * side, size, entry, mark, collateral and two liquidation prices:
 *   - hawkeye: on-chain Hawkeye simulation (client.rpc.hawkeye.viewLiquidationPrice)
 *   - api:     the `margin.positions[SYM].liquidationPrice` field in the Phoenix trader-state REST view
 * and the % difference between them.
 *
 * Env (optional): PHOENIX_API_URL, MAINNET_RPC_URL.
 */
import "dotenv/config";
import { createPhoenixClient, symbol as toSymbol } from "@ellipsis-labs/rise";

const API_URL = process.env.PHOENIX_API_URL ?? "https://perp-api.phoenix.trade";
const RPC_URL = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const QUOTE_LOTS_PER_USD = 1_000_000; // 1 quote lot = 0.000001 USD (docs: sdk/native-sol-collateral)

type MarketParams = { tickSize: number; baseLotsDecimals: number };

/**
 * ticks -> USD.  price = ticks * tickSize quote lots per base lot
 *               = ticks * tickSize / 1e6 USD per (10^-baseLotsDecimals base units)
 *               = ticks * tickSize * 10^baseLotsDecimals / 1e6 USD per base unit.
 * SOL: tickSize=100, baseLotsDecimals=2  =>  1 tick = $0.01.
 */
const ticksToUsd = (ticks: bigint | number | string, m: MarketParams) =>
  (Number(ticks) * m.tickSize * 10 ** m.baseLotsDecimals) / QUOTE_LOTS_PER_USD;
const lotsToBase = (lots: bigint | number | string, m: MarketParams) =>
  Number(lots) / 10 ** m.baseLotsDecimals;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T = any>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
  if (!res.ok) throw new Error(`GET ${path} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** Retry wrapper for the public RPC's 429s. */
async function withRetry<T>(fn: () => Promise<T>, label: string, tries = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries - 1) throw e;
      const wait = 1500 * (i + 1);
      console.error(`  ${label} failed (${(e as Error).message.slice(0, 120)}), retry in ${wait} ms`);
      await sleep(wait);
    }
  }
}

async function main() {
  const wallet = process.argv[2];
  const filterSymbol = process.argv[3]?.toUpperCase();
  if (!wallet) {
    console.error("usage: tsx spike-s5-phoenix.ts <WALLET_PUBKEY> [SYMBOL]");
    process.exit(1);
  }

  const client = createPhoenixClient({
    apiUrl: API_URL,
    rpcUrl: RPC_URL,
    exchangeMetadata: { stream: false },
  });

  // 1. Trader state via the SDK's REST client (all subaccounts in one snapshot).
  const state: any = await client.api.traders().getTraderStateSnapshot(wallet, { traderPdaIndex: 0 });
  const subaccounts: any[] = state?.snapshot?.subaccounts ?? [];
  console.log(`wallet ${wallet}  api slot ${state?.slot}  subaccounts [${subaccounts.map((s) => s.subaccountIndex).join(", ")}]`);

  const marketCache = new Map<string, MarketParams>();
  const market = async (sym: string) => {
    if (!marketCache.has(sym)) {
      const m = await getJson(`/v1/view/exchange/market/${sym}`);
      marketCache.set(sym, { tickSize: Number(m.tickSize), baseLotsDecimals: Number(m.baseLotsDecimals) });
    }
    return marketCache.get(sym)!;
  };

  const rows: Record<string, string | number>[] = [];
  for (const sub of subaccounts) {
    const idx: number = sub.subaccountIndex;
    const positions: any[] = Array.isArray(sub.positions) ? sub.positions : [];
    for (const p of positions) {
      const sym: string = p.symbol;
      if (filterSymbol && sym !== filterSymbol) continue;
      const m = await market(sym);
      const lots = BigInt(p.basePositionLots);
      if (lots === 0n) continue;

      // 2. Hawkeye: authoritative on-chain liquidation price (simulateTransaction, no send).
      const liq = await withRetry(
        () =>
          client.rpc.hawkeye.viewLiquidationPrice({
            authority: wallet as any,
            traderPdaIndex: 0,
            traderSubaccountIndex: idx,
            symbol: toSymbol(sym),
          }),
        `viewLiquidationPrice sub ${idx} ${sym}`,
      );
      if (liq.err || !liq.returnData) {
        console.error(`  hawkeye err sub ${idx} ${sym}:`, liq.err, liq.logs?.slice(-5));
        continue;
      }
      const d = liq.returnData.decoded;
      await sleep(400);

      const hawkLiq = ticksToUsd(d.liquidationPriceTicks, m);
      const apiLiqStr: string | undefined = sub.margin?.positions?.[sym]?.liquidationPrice?.ui;
      const apiLiq = apiLiqStr !== undefined ? Number(apiLiqStr) : NaN;
      const diffPct = Number.isFinite(apiLiq) ? ((hawkLiq - apiLiq) / apiLiq) * 100 : NaN;
      const mark = ticksToUsd(d.markPriceTicks, m);

      rows.push({
        sub: idx === 0 ? "0 (cross)" : `${idx} (iso)`,
        sym,
        side: lots > 0n ? "long" : "short",
        sizeBase: lotsToBase(lots < 0n ? -lots : lots, m),
        entryUsd: Number(p.entryPriceUsd),
        markUsd: mark,
        collateralUsd: Number(sub.collateral) / QUOTE_LOTS_PER_USD,
        effCollUsd: Number(d.effectiveCollateralQuoteLots) / QUOTE_LOTS_PER_USD,
        maintMarginUsd: Number(d.maintenanceMarginQuoteLots) / QUOTE_LOTS_PER_USD,
        status: String((d.status as any)?.label ?? JSON.stringify(d.status, (_k, v) => (typeof v === "bigint" ? v.toString() : v))),
        liqTicks: d.liquidationPriceTicks.toString(),
        liqHawkeyeUsd: hawkLiq,
        liqApiUsd: apiLiq,
        diffPct: Number.isFinite(diffPct) ? Number(diffPct.toFixed(4)) : "n/a",
        distToLiqPct: Number((((hawkLiq - mark) / mark) * 100).toFixed(3)),
      });
    }
  }

  if (rows.length === 0) {
    console.log("no open positions found");
  } else {
    console.table(rows);
  }

  // 3. Mark vs index (oracle) vs book, for the mark-source question.
  for (const sym of filterSymbol ? [filterSymbol] : [...new Set(rows.map((r) => String(r.sym)).concat("SOL"))]) {
    const m = await market(sym);
    const bbo = await withRetry(() => client.rpc.hawkeye.viewBbo({ symbol: toSymbol(sym) }), `viewBbo ${sym}`);
    if (bbo.err || !bbo.returnData) {
      console.error(`viewBbo ${sym} err`, bbo.err);
      continue;
    }
    const b = bbo.returnData.decoded;
    const apiMark = await getJson(`/v1/market/${sym}/mark-price`);
    console.log(
      `${sym} hawkeye bbo: bid ${b.bestBidTicks === null ? "-" : ticksToUsd(b.bestBidTicks, m)}` +
        ` ask ${b.bestAskTicks === null ? "-" : ticksToUsd(b.bestAskTicks, m)}` +
        ` mark ${ticksToUsd(b.markPriceTicks, m)} (slot ${b.markPriceLastUpdatedSlot})` +
        ` index ${ticksToUsd(b.indexPriceTicks, m)} (slot ${b.indexPriceLastUpdatedSlot})` +
        ` | api mark ${apiMark?.markPrice?.price} (slot ${apiMark?.markPrice?.slot})`,
    );
    await sleep(400);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
