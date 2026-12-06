/** The mark: a shield crossed by the dashed barrier line, the strike a wick has to reach. The line draws itself once on load. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <defs>
        <linearGradient id="logo-barrier" x1="1" y1="0" x2="23" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" className="logo-stop-a" />
          <stop offset="1" className="logo-stop-b" />
        </linearGradient>
      </defs>
      <path className="logo-shield" d="M12 2.75 19.25 5.4v6.1c0 4.55-2.9 7.95-7.25 9.75-4.35-1.8-7.25-5.2-7.25-9.75V5.4L12 2.75Z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
      <path className="logo-barrier" d="M1 12h22" stroke="url(#logo-barrier)" strokeWidth="2.5" strokeDasharray="5 3.5" />
    </svg>
  );
}
