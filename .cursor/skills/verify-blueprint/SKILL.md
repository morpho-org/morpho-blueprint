---
name: verify-blueprint
description: Boot the Morpho Blueprint Next.js app locally and prove its user-facing features work by driving them in a real browser (earn list, vault V1 and V2 pages, wallet connect and WalletConnect QR, deposit and withdraw up to the simulated Review, borrow and market pages, mobile market and vault drawers, legal pages, theme, 404, API routes). Use before and after any change to this repo, such as a dependency bump, to produce a pass/fail JSON report with screenshots.
---

# verify-blueprint

A JSON CLI that launches the app from this checkout, checks it is worth driving, drives every entry
of the feature map in `features/` with Playwright, and writes a report plus screenshots. It never
signs or sends a transaction.

All commands run from the repository root and print one JSON object on stdout. Exit code 0 means
`"ok": true`, 1 that a check or journey failed, and 3 (`drive-all` only) that nothing failed but a
journey was inconclusive: the watch address lacked a balance it needs, or OFAC screening failed
closed (see Evidence).

```bash
V=.cursor/skills/verify-blueprint/scripts/verify-blueprint.mjs
node $V setup                      # once per machine: playwright-core + Chromium under ~/.cache/verify-blueprint/pw
node $V launch                     # next build + next start on 127.0.0.1:3210
node $V doctor                     # is this instance worth driving?
node $V drive-all --label main     # every feature-map entry -> report.json + screenshots
node $V cleanup                    # stop what launch started; evidence stays
```

A proof run needs a fresh launch: run `cleanup`, then `launch` without `--skip-build`, right before
`drive-all`. `launch` also clears the data cached by earlier builds. A running instance keeps its
rendered pages, and when a page starts failing to render, Next goes on serving the last good copy, so
the page can still pass. A reused instance is fine for debugging, not for proof. `doctor` does not check
this.

## Launch

Prerequisites: `pnpm install --frozen-lockfile`, and the Vercel Preview variables in a
git-ignored `.env.local` (check `git check-ignore .env.local` first):

```bash
vercel link --yes --project morpho-blueprint --scope morpho-addmo --token "$VERCEL_TOKEN"
vercel env pull .env.local --environment=preview --yes --token "$VERCEL_TOKEN"
```

The Preview env is required, not the Development one: it carries `MORPHO_INTERNAL_API_URL` and
`MORPHO_INTERNAL_API_KEY`, so Core REST reads go to the internal deployment and the Blueprint API
routes turn on, as on Preview and Production. Without them the app falls back to the keyless public
API, which runs a different code path and rate-limits a full run. `doctor` fails when either is
missing. The pull also writes Vercel system variables (`VERCEL_*`, `TURBO_*`); the app reads none
of them, and you may delete them.

Never print, commit or screenshot `.env.local` values. Only variable names reach the report. Runs
stay read-only: the watch wallet refuses every signature.

`launch` refuses a port that is already taken, and it refuses to start a second instance on the same
port. By default it runs `pnpm exec next build` and then `pnpm exec next start -p 3210 -H 127.0.0.1`
in its own process group. Ready means `/earn` answers 200 with vault links in its HTML, usually
10 to 60 seconds after launch. Options:

- `--port <n>` (default 3210, or `VERIFY_BLUEPRINT_PORT`). Instances on different ports run side by
  side; a different checkout gets its own state key.
- `--mode dev` runs `next dev --turbopack` instead. Use it only to debug: the proof runs on the
  production build.
- `--skip-build` reuses the existing `.next` build. Only use it when that build came from this
  checkout.

State lives in `~/.cache/verify-blueprint/instances/` (override with `VERIFY_BLUEPRINT_HOME`),
including the server log at `<key>-<port>.log` and the build log at `.log.build`.

## Doctor

`doctor` is read-only. Run it first, and again whenever something looks off. It fails when:

- no instance was launched by this skill on the port, or its process died;
- the checkout moved since launch (`serves-checkout`): the instance would prove a different commit;
- `/earn` does not answer with vault rows;
- the Base RPC rejects a batch of 8 calls through `/api/rpc/8453` (deposit and withdraw simulate
  there). The mainnet batch result is reported as a warning only;
- required variables are missing (`NEXT_PUBLIC_REOWN_PROJECT_ID`, `MAINNET_RPC_URL_1`, `BASE_RPC_URL_1`,
  `MORPHO_INTERNAL_API_URL`, `MORPHO_INTERNAL_API_KEY`);
- Core REST, as the app reaches it, answers anything but 200. A 429 names the rate-limited target;
- Playwright cannot be loaded.

Each failed check carries a `hint` that says what to do.

## Drive

`drive-all` runs `doctor`, then one journey per file in `features/`, each in a fresh browser
context. If doctor fails, every feature is reported failed with doctor's reason and nothing is
driven. Options:

- `--features id1,id2` drives a subset. The report marks itself `partial`, and it is not proof of the
  whole map.
- `--label <name>` names the run directory; `--out <dir>` overrides it.
- `--watch-address <0x...>` pins the watch wallet's address. Pin it when comparing two runs, such as
  before and after a change.

The watch wallet journeys (`wallet-connect`, `vault-deposit`, `vault-withdraw`, `vault-drawers`) and `api-routes`
need a public Base address with funds. Without `--watch-address`, `drive-all` takes the first of the
1,000 largest Spark USDC depositors on Core REST that holds what every selected journey needs. Before each of
those journeys connects, its first step, `Check the watch address on chain`, reads the address's
code, USDC, ETH and Spark USDC position (shares, then `convertToAssets`) through the app's own
`/api/rpc/8453`, for a pinned address too:

| Journey | Needs on Base |
| --- | --- |
| `wallet-connect` | an EOA with 0.01 USDC in Spark |
| `vault-deposit` | an EOA with 100 USDC, 0.001 ETH and less than 9,800 USDC in Spark |
| `vault-withdraw` | an EOA with 50 to 9,800 USDC in Spark and 0.001 ETH |
| `vault-drawers` | an EOA with 0.01 USDC in Spark |
| `api-routes` | 0.01 USDC in Spark |

`vault-v2-actions-ethereum` and `vault-v2-actions-base` ignore `--watch-address`: each takes a depositor of
its own vault V2 (an EOA with 10 USDC, and 20 to 9,900 USDC in the vault, where the app shows cents).

Above 9,999 the position preview rounds to 10 USDC, and from a million to 10,000, which would hide a wrong
amount. The limits keep it below that, with what the journey deposits added.
When the address does not fit, or no depositor qualifies, the journey is `inconclusive` with every
balance read in its reason: neither a pass nor an app failure. Pass a funded `--watch-address`;
never lower the amounts. A failing `/api/rpc/8453` read fails the journey, since the wallet reads
through it too.
- `--country <ISO>` is the `x-vercel-ip-country` sent on same-origin requests (default `FR`).
- `--playwright-from <dir>` loads Playwright from another install.

`node $V features` checks that the map and the journeys match one to one.

The harness is Playwright (`scripts/journeys.mjs`) with ARIA-role locators. Wallet journeys inject
`scripts/watch-wallet.js`, an EIP-6963 wallet named `Verify Watch Wallet`. It exposes a public
address, forwards reads to the app's own `/api/rpc`, rejects every signing and sending method with
code 4001, and logs every request. Feature recipes, selectors and gotchas are in
[features/README.md](features/README.md) and its files.

## Evidence

Each run writes `~/.cache/verify-blueprint/runs/<label or timestamp>/`:

- `report.json` (`schema: verify-blueprint/report@1`): the revision (commit, dirty flag, Next
  build id, mode), the doctor result, the map/journey coverage, the watch wallet (address and the
  balances it had, or the depositors checked when none qualified), and per feature its `status`
  (`pass`, `fail` or `inconclusive`), its `reason` when it did not pass, every step with the
  action, expectation, observed detail and time, screenshots, page errors, same-origin 5xx,
  same-origin 429s (`rateLimited`), console errors, third-party failures, ignored requests and
  wallet requests. `summary` counts `passed` and `failed` and lists the `inconclusive` and
  `rateLimited` feature ids.
  When a feature failed, `quotaAfterRun` records one more Core REST probe. If it answers 429,
  each failed feature with a same-origin 5xx outside `/api/rpc` is flagged `quotaLimited` and
  listed in `summary.quotaLimited`: the `/api/account/*` routes turn a Core REST 429 into a 500, so
  the failure may be the quota, not the build. Rerun those after the window resets. `/api/rpc` is
  not Core REST, so its 5xx never sets the flag: it answers an upstream RPC failure with 429, 502 or
  504, which the client retries. Its 502 and 504 fail a journey. A 429 does not: it goes in the
  feature's `rateLimited` list, so a run that passed on retries still shows the rate limiting.
  api-routes is `inconclusive`, never a pass, when the server log shows its OFAC screen failed
  closed: the app answers `true` without screening when the sanctions oracle read fails, so that
  answer proves nothing about the build.
- `<feature>/<nn>-<state>.png`: the state after each key action, plus `failure.png` when a
  journey fails.

Proof standards:

- Drive the real user path: clicks and typing through the UI, routes as a user or browser reaches
  them. No internal setters or test-only endpoints.
- Record the action and the resulting state, not only the final screen.
- The only stand-ins sit at production boundaries: the watch wallet replaces a browser extension,
  and `x-vercel-ip-country` replaces Vercel's edge header. Data, RPC and WalletConnect are live.
- A missing precondition in the environment fails the journey with a `precondition:` reason. A
  watch address without the funds a journey needs makes it `inconclusive`. Never weaken a journey
  to get a pass; fix the environment or record it in the feature's Gotchas.
- Launch fresh for every proof run (see the top): a pass on a reused instance can come from an old
  cached page.
- A run proves the commit in `report.revision` only. If `dirty` is true, it proves uncommitted code.
- Compare two runs by feature `status` and screenshots; numbers move with live data.

## Cleanup

`cleanup` sends SIGTERM, then SIGKILL, to the process group `launch` started, then removes the
instance state. `--all` stops every instance this checkout launched. It never kills by process name
and never touches `runs/`, so the evidence survives. It also leaves `.next` and `.env.local` alone.

## Known environment limits (checked 2026-12-21)

- The skill needs the Preview env. The Development env has no internal API variables, so the app
  falls back to the keyless public API (5,000 requests per hour per IP). A launch plus one
  `drive-all` used about 765 of them, plus about 320 since the checks on the totals and the vault V2
  page, and on 2026-12-17 the second run of the hour ran out mid-run:
  wallet-connect failed on a 500 from the positions route, not on the build under test.
- On Node 26, Playwright 1.56.1 to 1.59.1 hangs while unpacking Chromium; 1.60.0 is the first release that
  installs. This applies to `--playwright-from` installs too.
- A launched instance keeps polling Core REST. Stop it with `cleanup` as soon as the run ends.
- RPC: Preview and Development set one Morpho eRPC endpoint per chain as `<CHAIN>_RPC_URL_1` and no
  `_2` fallback; a batch of 8 through `/api/rpc/1` and `/api/rpc/8453` answers 200 on Preview.
- The app skips an unset `<CHAIN>_RPC_URL_2`, so when that one endpoint fails, `/api/rpc/<chainId>`
  answers with its result on every chain: 429 when it rate-limits, 504 on a timeout, 502 otherwise.
- `/api/country` answers 500 in production mode when `x-vercel-ip-country` is missing. Vercel always
  sends it, so the journeys send it too.
