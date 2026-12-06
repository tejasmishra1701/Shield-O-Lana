// Opens the vault series the keeper's vault job would open now (it does the same every minute).
//   pnpm --filter @shield/keeper exec tsx src/tools/vault-open-series.ts
import { openSeriesExpiry, seriesTimes } from "@shield/sdk";
import { Chain } from "../chain.js";

async function main() {
  const chain = new Chain();
  const s = seriesTimes(openSeriesExpiry(Math.floor(Date.now() / 1000)));
  const have = (await chain.vaults()).some((v) => v.id === s.id);
  console.log(JSON.stringify({ ...s, close: new Date(s.closeTs * 1000).toISOString(), settle: new Date(s.settleTs * 1000).toISOString(), existed: have, sig: have ? null : await chain.vaultCreate(s.id, s.closeTs, s.settleTs) }));
}
main().then(() => process.exit(0)).catch((e) => (console.error(e), process.exit(1)));
