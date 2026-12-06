import "./globals.css";
import { WalletProvider } from "@/lib/wallet";
import { TopBar } from "@/components/TopBar";

export const metadata = { title: "Shield", description: "Liquidation protection for perp traders, priced by a pm-AMM and settled by Pyth." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WalletProvider>
          <TopBar />
          {children}
        </WalletProvider>
      </body>
    </html>
  );
}
