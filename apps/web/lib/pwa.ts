"use client";
import { useEffect, useSyncExternalStore } from "react";

/** Chrome and Edge hand over an install prompt when the app qualifies; it is kept here until the user asks for it. */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
let deferred: InstallEvent | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Register the service worker (production only: in dev it would cache hot-reload chunks) and listen for the install prompt. */
export function usePwaSetup() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const ready = (e: Event) => (e.preventDefault(), (deferred = e as InstallEvent), emit());
    const done = () => ((deferred = null), emit());
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", done);
    return () => (window.removeEventListener("beforeinstallprompt", ready), window.removeEventListener("appinstalled", done));
  }, []);
}

/** `install` is null until the browser offers one, and again after the app is installed. */
export function useInstall(): (() => Promise<void>) | null {
  const can = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => deferred != null,
    () => false,
  );
  if (!can) return null;
  return async () => {
    const e = deferred;
    if (!e) return;
    await e.prompt();
    await e.userChoice.catch(() => undefined);
    deferred = null;
    emit();
  };
}
