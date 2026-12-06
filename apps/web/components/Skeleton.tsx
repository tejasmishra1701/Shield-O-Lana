/** Placeholders shaped like the content they stand in for, so the page does not jump when data lands. */
export function SkeletonTable({ rows = 4, label = "Loading…" }: { rows?: number; label?: string }) {
  return (
    <div className="skel-rows" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="skel-row" key={i} aria-hidden>
          <span className="skel w-80" />
          <span className="skel w-60" />
          <span className="skel w-45" />
          <span className="skel w-60" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonStats({ count = 4 }: { count?: number }) {
  return (
    <div className={`stats ${count === 4 ? "four" : count === 2 ? "two" : ""}`} role="status" aria-label="Loading…">
      {Array.from({ length: count }, (_, i) => (
        <div className="stat" key={i} aria-hidden>
          <span className="skel w-45" />
          <span className="skel tall w-60" />
          <span className="skel meta w-80" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonQuote({ rows = 4 }: { rows?: number }) {
  return (
    <div className="kv skel-kv" role="status" aria-label="Getting a quote…">
      {Array.from({ length: rows }, (_, i) => [<span className="skel k" key={`k${i}`} aria-hidden />, <span className="skel" key={`v${i}`} aria-hidden />])}
    </div>
  );
}
