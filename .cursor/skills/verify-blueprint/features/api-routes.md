# API routes

The browser talks only to the app's own `/api/*` routes: an RPC proxy restricted to read methods,
per-account positions, rewards and OFAC screening, the visitor's country and a CSP report sink. The
app also serves `robots.txt`, `sitemap.xml` and a web manifest.

## Sub-features

- `api-rpc` proxies allow-listed read methods, refuses `eth_sendRawTransaction`, requires an
  `Origin` and rejects unconfigured chains.
- `api-account` serves vault positions, market positions, rewards and OFAC status for an address,
  and answers 400 for an invalid one.
- `api-withdrawable-assets` serves the most a vault can pay out right now.
- `api-country` returns the visitor's country from Vercel's header.
- `api-csp-report` accepts CSP violation reports.
- `site-files` serves `robots.txt`, `sitemap.xml` and `manifest.webmanifest`.

## How to get to it (user POV)

- The app calls these routes as a user browses; crawlers and browsers fetch the site files.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes and a watch address is resolved that holds at least 0.01 USDC in Spark USDC on
  Base, read on chain first; otherwise the journey is `inconclusive`. A position in another Base
  vault does not count.

- **RPC.** `POST /api/rpc/8453` `eth_chainId` with an `Origin` answers 200 `0x2105`;
  `eth_sendRawTransaction` answers 404; no `Origin` answers 401; `/api/rpc/5` answers 400.
- **Account.** `GET /api/account/<watch>/vault-positions` answers 200 with a Base position whose
  assets are above zero; `market-positions` answers 200 with markets on every
  configured chain; `rewards` answers 200 JSON; `is-ofac-sanctioned`
  answers `false`; `/api/account/zzz/rewards` answers 400.
- **Withdrawable assets.** `GET /api/vault/<chain>/<vault>/withdrawable-assets` answers 200 with the
  vault's `withdrawable_assets` on Core REST, within 1% of that figure, for one vault V1 and one V2.
  When they differ by more, both are read once more, since a withdrawal can land between the reads.
  The withdraw form refuses amounts above it, and sets no limit when the route fails.
- **Country.** `GET /api/country` with `x-vercel-ip-country: FR` answers `"FR"`.
- **CSP.** `POST /api/csp-report` with a legacy `csp-report` body answers 200.
- **Site files.** `robots.txt` disallows `/api/`, `sitemap.xml` lists `/earn`, the manifest is
  named `Morpho Blueprint`.
- **Proof.** Screenshot `01-api-results.png`, a table of every request with its status and the
  start of its body; the report keeps the same per step.

## Gotchas

- `/api/country` answers 500 when the request has no `x-vercel-ip-country` header and the server
  runs in production mode (`Response.json(undefined)`). Vercel always sets the header, so the
  journey sends it as the edge would.
- The positions routes fan out many Core REST reads. Without the Preview env they hit the keyless
  public API (5,000 requests per hour per IP) and answer 500 once it is spent.
- On Vercel, the CSP report becomes an analytics event; locally it goes nowhere.
- OFAC screening reads the sanctions oracle through `MAINNET_RPC_URL_1` directly and fails closed: an
  RPC error answers `true`. On 2026-12-17, before Preview moved to eRPC, its mainnet RPC answered
  "Public endpoint rate limit" and the step failed with `expected false, got true` (the server log names the RPC failure).
  That is the environment, not the build. The journey now reads the server log and reports the step
  `inconclusive` when it shows the fail-closed path; rerun with a working mainnet RPC.
