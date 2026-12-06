import "./globals.css";
import { Geist, Geist_Mono } from "next/font/google";
import { WalletProvider } from "@/lib/wallet";
import { TopBar } from "@/components/TopBar";

const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata = { title: "Shield", description: "Liquidation protection for perp traders, priced by a pm-AMM and settled by Pyth." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <WalletProvider>
          <TopBar />
          {children}
        </WalletProvider>
      </body>
    </html>
  );
}
