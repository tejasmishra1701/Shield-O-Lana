import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${BRAND}: liquidation shields`,
    short_name: BRAND,
    description: "Liquidation protection for perp traders, priced by a pm-AMM and settled by Pyth.",
    id: "/",
    start_url: "/positions",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a0d14",
    theme_color: "#0a0d14",
    categories: ["finance"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "My Shields", url: "/shields" },
      { name: "Markets", url: "/markets" },
      { name: "Earn", url: "/earn" },
    ],
  };
}
