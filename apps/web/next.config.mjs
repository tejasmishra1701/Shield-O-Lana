import path from "path";
import { fileURLToPath } from "url";
import { config } from "dotenv";

// Local dev reads the repo-root .env; on Vercel the same names are set in the project settings.
config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env"), quiet: true });

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@shield/sdk"],
  // Anchor and the pm-AMM SDK load cleanly only as CommonJS in Node (SPEC Section 6).
  serverExternalPackages: ["@pm-amm/sdk", "@anchor-lang/core"],
  env: { NEXT_PUBLIC_ENABLE_DEMO: process.env.ENABLE_DEMO_EXPIRY ?? "false" },
};
export default nextConfig;
