import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { WalletProvider } from "@/lib/wallet";
import { TopBar } from "@/components/TopBar";
import { RouteProgress } from "@/components/RouteProgress";
import { Splash } from "@/components/Splash";
import { Pwa } from "@/components/Pwa";
import { BRAND } from "@/lib/brand";

const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "dark light",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f2ea" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};
export const metadata: Metadata = {
  title: { default: `${BRAND}: liquidation shields for perp traders`, template: `%s · ${BRAND}` },
  description: "Liquidation protection for perp traders, priced by a pm-AMM and settled by Pyth.",
  applicationName: BRAND,
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

// Runs before first paint: resolves the theme (saved choice, else the system's) so there is no flash of the wrong one,
// and marks a session that has already seen the intro so it does not replay on every page load.
const BOOT = `(function(){try{var d=document.documentElement,t=localStorage.getItem("theme"),m=t==="light"||t==="dark"?t:"system";d.dataset.mode=m;d.dataset.theme=m==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):m;if(sessionStorage.getItem("intro")||location.pathname.indexOf("/embed")===0)d.dataset.seen="1";else sessionStorage.setItem("intro","1")}catch(e){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      </head>
      <body>
        <Splash />
        <a className="skip" href="#main">
          Skip to content
        </a>
        <RouteProgress />
        <Pwa />
        <WalletProvider>
          <TopBar />
          {children}
        </WalletProvider>
      </body>
    </html>
  );
}
