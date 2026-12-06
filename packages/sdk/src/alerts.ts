// Which of a wallet's shields deserve an alert right now. Pure, so the web app can run it on every poll:
// `fired` holds the alerts already shown and comes back with the new ones added.
export type AlertRow = {
  shield: string;
  asset?: string;
  direction: "below" | "above";
  strike: number;
  expiryTs: number;
  createdTs: number;
  status: "Open" | "Touched" | "ResolvedYes" | "ResolvedNo";
  claimed: boolean;
  /** YES shares still held; 0 once the cover is sold or paid. */
  yes: number;
};

export type ShieldAlert = { key: string; kind: "touched" | "expiring" | "expired"; shield: string; title: string; body: string };

/** The warning starts in the last fifth of the shield's life, and never earlier than this before expiry. */
const EXPIRING_MAX_SECS = 1800;

const price = (x: number) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function shieldAlerts(rows: AlertRow[], fired: ReadonlySet<string>, now: number, opts: { silent?: boolean } = {}): { alerts: ShieldAlert[]; fired: Set<string> } {
  const next = new Set(fired);
  const alerts: ShieldAlert[] = [];
  const push = (a: ShieldAlert) => {
    if (next.has(a.key)) return;
    next.add(a.key);
    if (!opts.silent) alerts.push(a);
  };
  for (const r of rows) {
    const asset = r.asset ?? "SOL";
    const what = `${asset} ${r.direction === "below" ? "down to" : "up to"} ${price(r.strike)}`;
    const held = r.yes > 0.000001 && !r.claimed;
    if ((r.status === "Touched" || r.status === "ResolvedYes") && held) {
      push({ key: `touched:${r.shield}`, kind: "touched", shield: r.shield, title: `Shield touched: ${what}`, body: `${asset} reached the strike. ${r.yes.toFixed(2)} USDC is ready to claim now` });
    } else if (r.status === "ResolvedNo") {
      push({ key: `expired:${r.shield}`, kind: "expired", shield: r.shield, title: `Shield expired: ${what}`, body: `${asset} did not touch the strike. Renew it to stay protected` });
    } else if (r.status === "Open" && held && now < r.expiryTs) {
      const lead = Math.min(EXPIRING_MAX_SECS, (r.expiryTs - r.createdTs) * 0.2);
      const left = r.expiryTs - now;
      if (left <= lead) {
        const mins = Math.max(1, Math.round(left / 60));
        push({ key: `expiring:${r.shield}`, kind: "expiring", shield: r.shield, title: `Shield expires in ${mins} min: ${what}`, body: "No touch so far. Protection ends at expiry unless you renew" });
      }
    }
  }
  return { alerts, fired: next };
}
