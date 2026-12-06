import * as fs from "fs";
import * as path from "path";
import { config } from "dotenv";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name} (see .env.example)`);
  return v;
}

export function loadKeypair(spec: string): Keypair {
  if (fs.existsSync(spec)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(spec, "utf8"))));
  }
  return Keypair.fromSecretKey(bs58.decode(spec));
}

export const devnet = () => new Connection(need("DEVNET_RPC_URL"), "confirmed");
export const keeper = () => loadKeypair(need("KEEPER_KEYPAIR"));
export const shieldProgramId = () => new PublicKey(need("SHIELD_PROGRAM_ID"));
export const pmAmmProgramId = () => new PublicKey(need("PM_AMM_PROGRAM_ID"));
export const collateralMint = () => new PublicKey(need("COLLATERAL_MINT"));

/** Hermes client with the Pyth API key (required since Pyth's 2026-08-26 change). */
export function hermes() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { HermesClient } = require("@pythnetwork/hermes-client");
  const key = process.env.PYTH_API_KEY;
  return new HermesClient(need("HERMES_URL"), key ? { headers: { Authorization: `Bearer ${key}` } } : {});
}
