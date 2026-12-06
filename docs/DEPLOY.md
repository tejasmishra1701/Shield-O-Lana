# Deploy: keeper on Render, web app on Vercel (both free)

Live: keeper https://shield-keeper.onrender.com, web app https://shield-o-lana.vercel.app.

The keeper and web app each read the same environment names as `.env`. Secrets go into each
dashboard by hand and are never committed.

## 1. Keeper on Render

1. Sign in at https://render.com with GitHub (no card needed for the free plan).
2. **New → Blueprint**, pick the `Shield-O-Lana` repository. Render reads `render.yaml` and proposes
   the `shield-keeper` web service.
3. Fill the four secret variables it asks for:
   - `DEVNET_RPC_URL`, `MAINNET_RPC_URL`, `PYTH_API_KEY`: copy the values from your local `.env`.
   - `KEEPER_KEYPAIR`: the keeper wallet's secret key as a JSON byte array. Print it in WSL with
     `cat ~/.config/solana/shield-keeper.json` and paste the whole `[...]` line. Treat it like a password.
4. Apply. The first build takes a few minutes. When it is live, open
   `https://<your-service>.onrender.com/health` and check that `ok` is `true` and `jobs` has entries.

### Keep it awake

Render's free services sleep after 15 minutes without requests, which would stop the watcher.

1. Sign up at https://cron-job.org (free).
2. Create a job: URL `https://<your-service>.onrender.com/health`, every 10 minutes, GET.

The free plan has 750 instance hours a month, enough for one service running all the time.

**Run only one keeper.** Stop the local keeper (`pnpm --filter @shield/keeper dev`) once Render
is live, so two keepers don't race to create the same markets.

## 2. Web app on Vercel

1. Sign in at https://vercel.com with GitHub (Hobby plan, free).
2. **Add New → Project**, import `Shield-O-Lana`. Vercel offers a multi-service import; choose **Import single project** on `web`.
3. **Root Directory** is then `apps/web`. Vercel detects Next.js and pnpm. The `build` script compiles `@shield/sdk` first, and a root pnpm override keeps `uuid` CommonJS for `rpc-websockets`, because Vercel functions cannot `require()` ES modules.
4. Environment variables (Production):
   - `DEVNET_RPC_URL`: from `.env` (used only by server routes, never sent to the browser)
   - `SHIELD_PROGRAM_ID` = `8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ`
   - `PM_AMM_PROGRAM_ID` = `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
   - `COLLATERAL_MINT` = `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
   - `KEEPER_URL` = `https://<your-service>.onrender.com`
   - `ENABLE_DEMO_EXPIRY` = `true`
5. Deploy. Open the URL, press **Faucet**, then **Fill a demo position** and **Shield**.

The repository is private, so Vercel and Render need access to it when you import (both ask
during sign-in). Make it public before submission (SPEC Section 11).
