export const metadata = { title: "Shield", description: "Leverage that survives the wick." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div>Devnet play money. Phoenix positions are live mainnet data.</div>
        {children}
      </body>
    </html>
  );
}
