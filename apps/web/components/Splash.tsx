import { BRAND } from "@/lib/brand";

const SHIELD = "M12 2.75 19.25 5.4v6.1c0 4.55-2.9 7.95-7.25 9.75-4.35-1.8-7.25-5.2-7.25-9.75V5.4L12 2.75Z";

/**
 * The intro, once per browser session: a dot appears on an empty screen, traces the shield, then a second dot runs the
 * barrier line across it and the name settles underneath. It is CSS only, so it always dismisses itself.
 */
export function Splash() {
  return (
    <div className="splash" aria-hidden>
      <svg viewBox="0 0 24 24" width={112} height={112} fill="none">
        <path className="splash-shield" d={SHIELD} pathLength={1} />
        <path className="splash-barrier" d="M1 12h22" />
        <circle className="splash-dot shield" r={1.15} />
        <circle className="splash-dot barrier" r={1.15} />
      </svg>
      <span className="splash-name" translate="no">
        {BRAND}
      </span>
    </div>
  );
}
