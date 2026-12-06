"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/** A thin line under the devnet strip while the next page loads, so a click on a nav link answers at once. */
export function RouteProgress() {
  const path = usePathname();
  const [on, setOn] = useState(false);
  useEffect(() => setOn(false), [path]);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setOn(false), 10_000);
    return () => clearTimeout(t);
  }, [on]);
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.origin !== location.origin || a.pathname === location.pathname) return;
      setOn(true);
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, []);
  return <div className={`progress ${on ? "on" : ""}`} aria-hidden />;
}
