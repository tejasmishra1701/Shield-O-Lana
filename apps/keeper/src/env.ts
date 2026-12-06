import * as fs from "fs";
import * as path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { config } from "dotenv";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export const require = createRequire(import.meta.url);
export const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "../../..");
config({ path: path.join(repoRoot, ".env"), quiet: true });

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name} (see .env.example)`);
  return v;
}

/** KEEPER_KEYPAIR: a file path, a JSON byte array, or base58. */
export function loadKeypair(spec: string): Keypair {
  if (spec.trim().startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(spec)));
  if (fs.existsSync(spec)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(spec, "utf8"))));
  return Keypair.fromSecretKey(bs58.decode(spec));
}

export const env = {
  devnetRpc: () => need("DEVNET_RPC_URL"),
  mainnetRpc: () => need("MAINNET_RPC_URL"),
  keeper: () => loadKeypair(need("KEEPER_KEYPAIR")),
  shieldProgramId: () => new PublicKey(need("SHIELD_PROGRAM_ID")),
  pmAmmProgramId: () => new PublicKey(need("PM_AMM_PROGRAM_ID")),
  collateralMint: () => new PublicKey(need("COLLATERAL_MINT")),
  hermesUrl: () => need("HERMES_URL"),
  pythApiKey: () => process.env.PYTH_API_KEY,
  phoenixApiUrl: () => need("PHOENIX_API_URL"),
  demoEnabled: () => process.env.ENABLE_DEMO_EXPIRY === "true",
  /** KEEPER_JOBS=off serves the API only: for a local keeper beside the hosted one, so the two never race on-chain. */
  jobsEnabled: () => process.env.KEEPER_JOBS !== "off",
  port: () => Number(process.env.PORT ?? 8787),
};

export const devnet = () => new Connection(env.devnetRpc(), "confirmed");
