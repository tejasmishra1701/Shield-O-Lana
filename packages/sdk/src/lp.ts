// What a liquidity position is worth (SPIKES: open liquidity). An LP owns a share of the pool's YES and NO
// reserves plus residual tokens the pool has already released to it. Amounts are raw 6-decimal units.
export type LpEstimate = { share: number; yes: number; no: number; value: number; ifTouch: number; ifNoTouch: number };

export function lpEstimate(a: { shares: bigint; totalShares: bigint; reserveYes: number; reserveNo: number; excessYes: number; excessNo: number; price: number; cumYesPerShare?: bigint; cumNoPerShare?: bigint; yesCheckpoint?: bigint; noCheckpoint?: bigint }): LpEstimate {
  // Shares are Q64.64, far past 2^53: scale the ratio in integers before converting.
  const share = a.totalShares > 0n ? Number((a.shares * 1_000_000_000_000n) / a.totalShares) / 1e12 : 0;
  // Shares and the per-share accumulators are both scaled by 2^48.
  const pending = (cum?: bigint, checkpoint?: bigint) => (cum != null && checkpoint != null && cum > checkpoint ? Number(((cum - checkpoint) * a.shares) >> 96n) : 0);
  const yes = share * a.reserveYes + a.excessYes + pending(a.cumYesPerShare, a.yesCheckpoint);
  const no = share * a.reserveNo + a.excessNo + pending(a.cumNoPerShare, a.noCheckpoint);
  const p = Number.isFinite(a.price) ? a.price : 0;
  return { share, yes, no, value: yes * p + no * (1 - p), ifTouch: yes, ifNoTouch: no };
}
