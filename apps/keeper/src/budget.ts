// Spending caps for the rebalancer: one per market and one for the whole treasury, both reset each hour.
export class HourlyBudget {
  private hour = -1;
  private spent = new Map<string, number>();
  private all = 0;

  constructor(
    private perKey: number,
    private total: number,
  ) {}

  private roll(t: number) {
    const h = Math.floor(t / 3600);
    if (h === this.hour) return;
    this.hour = h;
    this.spent.clear();
    this.all = 0;
  }

  /** What `key` may still spend this hour. */
  left(key: string, t: number): number {
    this.roll(t);
    return Math.max(0, Math.min(this.perKey - (this.spent.get(key) ?? 0), this.total - this.all));
  }

  spend(key: string, amount: number, t: number) {
    this.roll(t);
    this.spent.set(key, (this.spent.get(key) ?? 0) + amount);
    this.all += amount;
  }
}
