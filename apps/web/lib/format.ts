const USD = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const usd = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : "$" + USD.format(x));
/** A plain amount with thousands separators: shares, balances, table cells. */
export const amount = (x: number | null | undefined, dp = 2) =>
  x == null || !Number.isFinite(x) ? "—" : dp === 2 ? USD.format(x) : new Intl.NumberFormat("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp }).format(x);
export const usdc = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${USD.format(x)} USDC`);
export const pct = (x: number | null | undefined, dp = 1) => (x == null || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(dp)}%`);
export const localTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export function countdown(ts: number, now = Date.now() / 1000) {
  let s = Math.max(0, Math.floor(ts - now));
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
