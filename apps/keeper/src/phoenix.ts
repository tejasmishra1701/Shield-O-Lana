// Phoenix positions for a wallet (mainnet, read-only: views and simulations, never a transaction).
import { env, require } from "./env.js";
import { ASSETS } from "@shield/sdk";

const QUOTE_LOTS_PER_USD = 1_000_000;

export type MarketParams = { tickSize: number; baseLotsDecimals: number };
export type PhoenixPosition = {
  symbol: string;
  side: "long" | "short";
  sizeBase: number;
  entryPrice: number;
  markPrice: number | null;
  collateralUsd: number;
  liqPrice: number | null;
  liqSource: "hawkeye" | "api" | null;
  subaccount: number;
};
type OnChain = { liqPrice: number; markPrice: number };

/** SOL: tickSize 100, baseLotsDecimals 2, so 1 tick = $0.01 (docs/SPIKES.md S5). */
export const ticksToUsd = (ticks: bigint | number | string, m: MarketParams) => (Number(ticks) * m.tickSize * 10 ** m.baseLotsDecimals) / QUOTE_LOTS_PER_USD;

/** One row per open position. The Hawkeye view is authoritative; the API's own figure is the fallback. */
export function rowsFromSnapshot(subaccounts: any[], params: Record<string, MarketParams>, onChain: (subaccount: number, symbol: string) => OnChain | undefined): PhoenixPosition[] {
  const rows: PhoenixPosition[] = [];
  for (const sub of subaccounts) {
    const idx = Number(sub.subaccountIndex);
    for (const p of Array.isArray(sub.positions) ? sub.positions : []) {
      const m = params[p.symbol];
      const lots = BigInt(p.basePositionLots ?? 0);
      if (!m || lots === 0n) continue;
      const view = onChain(idx, p.symbol);
      const api = Number(sub.margin?.positions?.[p.symbol]?.liquidationPrice?.ui);
      const apiOk = Number.isFinite(api) && api > 0;
      rows.push({
        symbol: p.symbol,
        side: lots > 0n ? "long" : "short",
        sizeBase: Number(lots < 0n ? -lots : lots) / 10 ** m.baseLotsDecimals,
        entryPrice: Number(p.entryPriceUsd),
        markPrice: view?.markPrice ?? null,
        collateralUsd: Number(sub.collateral) / QUOTE_LOTS_PER_USD,
        liqPrice: view?.liqPrice ?? (apiOk ? api : null),
        liqSource: view ? "hawkeye" : apiOk ? "api" : null,
        subaccount: idx,
      });
    }
  }
  return rows;
}

let client: any = null;
const marketCache = new Map<string, MarketParams>();
const cache = new Map<string, { at: number; rows: PhoenixPosition[] }>();

async function marketParams(symbol: string): Promise<MarketParams | undefined> {
  if (!marketCache.has(symbol)) {
    const r = await fetch(`${env.phoenixApiUrl()}/v1/view/exchange/market/${symbol}`);
    if (!r.ok) return undefined;
    const m: any = await r.json();
    marketCache.set(symbol, { tickSize: Number(m.tickSize), baseLotsDecimals: Number(m.baseLotsDecimals) });
  }
  return marketCache.get(symbol);
}

/** Assets Shield has barrier markets for. */
const SUPPORTED = new Set<string>(ASSETS);

/** Open positions of `wallet` in supported assets, across the cross account and every isolated subaccount. Cached 15 s. */
export async function fetchPositions(wallet: string): Promise<PhoenixPosition[]> {
  const hit = cache.get(wallet);
  if (hit && Date.now() - hit.at < 15_000) return hit.rows;
  const rise = require("@ellipsis-labs/rise");
  client ??= rise.createPhoenixClient({ apiUrl: env.phoenixApiUrl(), rpcUrl: env.mainnetRpc(), exchangeMetadata: { stream: false } });

  const state: any = await client.api.traders().getTraderStateSnapshot(wallet, { traderPdaIndex: 0 });
  const subs: any[] = state?.snapshot?.subaccounts ?? [];
  const open = subs.flatMap((s) => (Array.isArray(s.positions) ? s.positions : []).filter((p: any) => SUPPORTED.has(String(p.symbol)) && BigInt(p.basePositionLots ?? 0) !== 0n).map((p: any) => ({ sub: Number(s.subaccountIndex), symbol: String(p.symbol) })));

  const params: Record<string, MarketParams> = {};
  for (const symbol of new Set(open.map((o) => o.symbol))) {
    const m = await marketParams(symbol);
    if (m) params[symbol] = m;
  }

  const views = new Map<string, OnChain>();
  await Promise.all(
    open.slice(0, 12).map(async (o) => {
      const m = params[o.symbol];
      if (!m) return;
      try {
        const r = await client.rpc.hawkeye.viewLiquidationPrice({ authority: wallet, traderPdaIndex: 0, traderSubaccountIndex: o.sub, symbol: rise.symbol(o.symbol) });
        const d = r?.returnData?.decoded;
        if (r?.err || !d) return;
        const liqPrice = ticksToUsd(d.liquidationPriceTicks, m);
        if (liqPrice > 0) views.set(`${o.sub}:${o.symbol}`, { liqPrice, markPrice: ticksToUsd(d.markPriceTicks, m) });
      } catch (e: any) {
        if (process.env.DEBUG_PHOENIX) console.error("hawkeye", o, e?.message);
        // The API figure covers a failed simulation.
      }
    }),
  );

  const rows = rowsFromSnapshot(subs, params, (sub, symbol) => views.get(`${sub}:${symbol}`));
  cache.set(wallet, { at: Date.now(), rows });
  return rows;
}
