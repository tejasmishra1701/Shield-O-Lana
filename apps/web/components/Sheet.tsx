"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Matches the closing animation in globals.css. */
const EXIT_MS = 160;

/** The one modal surface: closes on Escape and on a click outside, keeps Tab inside, and hands focus back to whatever opened it. */
export function Sheet({ meta, title, onClose, children }: { meta: ReactNode; title: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();
  const [closing, setClosing] = useState(false);
  const leaving = useRef(false);

  /** Play the exit, then tell the owner to unmount. */
  const dismiss = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    setClosing(true);
    setTimeout(() => close.current(), EXIT_MS);
  }, []);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    el.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return dismiss();
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return e.preventDefault();
      const first = items[0], last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === el)) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && at === last) (e.preventDefault(), first.focus());
      else if (!el.contains(at)) (e.preventDefault(), first.focus());
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [dismiss]);

  return (
    <div className={`overlay ${closing ? "closing" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && dismiss()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
        <div className="sheet-h">
          <span className="meta">{meta}</span>
          <button className="icon ghost" onClick={dismiss} aria-label="Close">
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <h2 className="promise" id={titleId}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
