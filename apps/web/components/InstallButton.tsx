"use client";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Sheet } from "@/components/Sheet";
import { BRAND } from "@/lib/brand";
import { useInstall } from "@/lib/pwa";

type Kind = "ios" | "android" | "desktop";

const STEPS: Record<Kind, string[]> = {
  ios: ["Open this page in Safari", "Tap the Share button", "Choose Add to Home Screen, then Add"],
  android: ["Open the browser menu, the three dots at the top", "Choose Install app or Add to Home screen", "Confirm with Install"],
  desktop: ["In Chrome or Edge, click the install icon at the right of the address bar", "Or open the browser menu and choose Install " + BRAND, "Safari on a Mac: File, then Add to Dock"],
};

/**
 * Install the app. Chrome and Edge hand over a one-click prompt; Safari and Firefox do not, so there the button opens
 * the steps for that device instead. It hides once the app is running installed.
 */
export function InstallButton({ label = false }: { label?: boolean }) {
  const install = useInstall();
  const [standalone, setStandalone] = useState(true);
  const [kind, setKind] = useState<Kind>("desktop");
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(display-mode: standalone)");
    const read = () => setStandalone(mq.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    read();
    mq.addEventListener("change", read);
    window.addEventListener("appinstalled", read);
    const ua = navigator.userAgent;
    setKind(/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ios" : /Android/.test(ua) ? "android" : "desktop");
    return () => (mq.removeEventListener("change", read), window.removeEventListener("appinstalled", read));
  }, []);

  if (standalone) return null;
  const text = `Install ${BRAND}`;
  return (
    <>
      <button className={label ? "small install" : "icon ghost install"} onClick={() => (install ? void install() : setHelp(true))} aria-label={label ? undefined : text} title={label ? undefined : text}>
        <Download size={16} strokeWidth={1.5} aria-hidden />
        {label && text}
      </button>
      {help && (
        <Sheet meta="Works offline, opens full screen" title={`Install ${BRAND} on this device`} onClose={() => setHelp(false)}>
          <ol className="howto">
            {STEPS[kind].map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <p className="note">{BRAND} installs from the browser, with no app store and no download file</p>
        </Sheet>
      )}
    </>
  );
}
