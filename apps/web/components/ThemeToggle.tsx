"use client";
import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Mode = "system" | "light" | "dark";
const NEXT: Record<Mode, Mode> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Mode, string> = { system: "System", light: "Light", dark: "Dark" };
const BG = { light: "#f5f2ea", dark: "#000000" };

const systemTheme = () => (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");

/** Paint a mode: the resolved theme goes on <html>, and the browser chrome follows. The inline script in layout.tsx does the same before first paint. */
function apply(mode: Mode) {
  const theme = mode === "system" ? systemTheme() : mode;
  const d = document.documentElement;
  d.dataset.theme = theme;
  d.dataset.mode = mode;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", BG[theme]));
}

/** One button that steps through System, Light and Dark. The choice is kept in this browser. */
export function ThemeToggle() {
  const [mode, setMode] = useState<Mode | null>(null);
  useEffect(() => {
    const saved = localStorage.getItem("theme");
    const m: Mode = saved === "light" || saved === "dark" ? saved : "system";
    setMode(m);
    apply(m);
  }, []);
  useEffect(() => {
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const on = () => apply("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [mode]);

  function step() {
    const m = NEXT[mode ?? "system"];
    if (m === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", m);
    setMode(m);
    apply(m);
  }

  const shown = mode ?? "system";
  const Icon = shown === "light" ? Sun : shown === "dark" ? Moon : Monitor;
  const text = `Theme: ${LABEL[shown]}. Switch to ${LABEL[NEXT[shown]]}`;
  return (
    <button className="small ghost icon theme" onClick={step} aria-label={text} title={text}>
      <Icon size={16} strokeWidth={1.5} key={shown} aria-hidden />
    </button>
  );
}
