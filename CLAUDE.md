# Shield

Liquidation protection for perp traders: barrier markets on the PREDICT pm-AMM,
resolved from Pyth prices. Solana devnet. Deadline: Wed 9 Dec 2026, 02:30 IST.

## Spec
docs/SPEC.md is the source of truth. Read sections 1-3 once per session.
Then read only the section for the task in hand:
- program work -> section 5
- any external SDK, or a fact marked as a spike -> section 6
- keeper -> section 7
- web app -> section 8
- what to do next, done criteria, cut lines -> section 9
- tests and demo -> section 10
- README and submission text -> section 11
Constants: section 3 Parameters, mirrored in packages/sdk/src/params.ts.

## Spikes
docs/SPIKES.md records what has been verified. Check it before relying on an
integration detail. Add an entry when a fact is confirmed or a fallback is applied.

## Rules
- One milestone at a time. Commit when its criterion in section 9 is met.
- Every transaction uses the devnet RPC and the devnet mUSDC mint. Mainnet is read-only.
- Secrets live in .env.
- Test first for packages/sdk pricing and for program invariants
  (superpowers:test-driven-development). On a failure use
  superpowers:systematic-debugging. Before calling a milestone done use
  superpowers:verification-before-completion.
- Reply briefly: what changed, what was verified, what is next.

## Commands
Rust/Anchor run in WSL; TypeScript runs on Windows (PowerShell or Git Bash).
- Program build (WSL; devnet only accepts SBPF v3, see docs/SPIKES.md):
  `wsl bash -lc 'cd "/mnt/d/solana hackathon" && cargo-build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/shield/Cargo.toml --sbf-out-dir target/deploy && anchor idl build -p shield -o target/idl/shield.json'`
  then copy the IDL: `wsl bash -lc 'cat ~/shield-target/idl/shield.json' > packages/sdk/src/idl/shield.json`
  (`anchor build` alone produces a v0-v2 binary that devnet rejects.)
- `anchor idl build` switches the Solana CLI back to 3.1.10, which refuses the v3 binary. Before a deploy re-link 4.5:
  `wsl bash -lc 'ln -sfn ~/.local/share/solana/install/releases/4.5.0-rc.1/solana-release ~/.local/share/solana/install/active_release'`
- Program deploy (WSL, solana-cli 4.5.0-rc.1, devnet via Helius):
  `wsl bash -lc 'cd "/mnt/d/solana hackathon" && solana program deploy target/deploy/shield.so --program-id target/deploy/shield-keypair.json'`
- Rust tests (WSL): `wsl bash -lc 'cd "/mnt/d/solana hackathon" && cargo test -p shield'`
- TS build / test (Windows): `pnpm -r build`, `pnpm -r test`
- Devnet scripts: `pnpm --filter @shield/scripts exec tsx <script>.ts`
- Keeper / web dev: `pnpm --filter @shield/keeper dev`, `pnpm --filter @shield/web dev`
- Balances: `pnpm --filter @shield/scripts exec tsx balances.ts [wallet]`
- In Git Bash, prefix `wsl` calls with `MSYS_NO_PATHCONV=1` so /mnt paths are not rewritten.

## Environment
- Dev machine is Windows 11. Solana CLI and Anchor run inside WSL (Ubuntu);
  the repo is reachable there at /mnt/d/solana hackathon.
- Repo: https://github.com/tejasmishra1701/Shield-O-Lana (private for now; make
  public before submission).
