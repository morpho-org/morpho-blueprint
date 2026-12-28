# Blueprint verification map

This directory is the maintained source for verifying what a Morpho Blueprint user can do. Each file
below is one feature; its file name is the feature ID that `drive-all` runs, and
`scripts/journeys.mjs` holds one journey per file. `verify-blueprint.mjs features` fails when a file
has no journey or a journey has no file.

## Baseline preconditions

- The app is launched by this skill (`verify-blueprint.mjs launch`) from this checkout, on
  `http://127.0.0.1:3210` by default, and `doctor` passes. Never drive an instance this skill did
  not start.
- `.env.local` holds the Vercel Preview variables
  (`vercel env pull .env.local --environment=preview`). It is git-ignored; never print, commit or
  screenshot its values.
- Data is live: Core REST through the internal deployment in `MORPHO_INTERNAL_API_URL` (with the
  Blueprint API routes on, as on Preview and Production), Merkl, and the RPC URLs from `.env.local`.
- Wallet journeys use a watch-only injected wallet (`scripts/watch-wallet.js`) for a public address
  that holds Base USDC, Base ETH and a Spark USDC position. `drive-all` picks it from Core REST
  unless `--watch-address` is given, and records it in the report. The vault V2 action journeys each pick a
  depositor of their own vault instead. Each journey that uses it reads
  its balances on chain before it connects (see the table in `SKILL.md`).

## Driving conventions

- Every journey starts in a fresh browser context at 1440x900, so no state leaks between features.
- Prefer ARIA roles and accessible names (`getByRole("button", { name: "Review" })`) over CSS. The
  table rows have no row role; they are `main article a[href^="/earn/"]` and `a[href^="/borrow/"]`.
- Numbers render digit by digit (NumberFlow), so `$52.36M` reads `$ 5 2 . 3 6 M` in text and ARIA.
  Assertions collapse the spaces first. That also joins two neighbouring numbers without a suffix
  (`3,273.88 3,373.88`), so read such a pair one `number-flow-react` element at a time.
- Check a figure against its source (Core REST or the chain), not only its format: `$0.00` and
  `0.00%` have the right format too. Open the page with `openFresh` first: after a page expires, Next
  serves the old copy once more, which can be hours old on a reused instance. For a page reached by a
  click, call `refreshCached` on its route before the journey starts.
- Same-origin requests carry `x-vercel-ip-country`, which Vercel's edge adds in production.
  `/_vercel/insights` and `/_vercel/speed-insights` exist only on Vercel; the journeys answer them
  with 204 and list them under `ignored`.
- Never sign or send a transaction. The watch wallet rejects every signing and sending method with
  code 4001, logs each request, and a journey fails if any signing request reaches it.

## Proof and failure reporting

- Each step records the user action, the expected end state and what was observed (`detail`).
- Each feature records screenshots of the resulting states, page errors, same-origin 5xx responses,
  same-origin 429s (which do not fail it), console errors, third-party 4xx/5xx, ignored requests
  and, for wallet journeys, every wallet request.
- A feature fails on its first unmet step, an uncaught page error, the app's error boundary
  (`Oops! Something went wrong.`) or a same-origin 5xx. A missing precondition is a failure whose
  reason starts with `precondition:`; it is never skipped or reported through another path.
- A watch address that lacks the funds a journey needs, read on chain before it connects, makes the
  journey `inconclusive` with a reason that starts with `inconclusive:` and lists the balances.
- `drive-all` exits 0 only when every mapped feature passes and the map and journeys match. It exits
  3 when nothing failed but a journey was inconclusive, and 1 otherwise.

## Feature entry contract

Each feature file has an H1 title, one paragraph on the user-visible behavior, then exactly four H2
sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-blueprint`, and
`Gotchas`.

## Features

- [Earn vault list](./earn-vault-list.md): the landing table, chain filter and opening a vault.
- [Vault page](./vault-page.md): header, key metrics, charts and the market allocation.
- [Vault V2 page](./vault-v2-page.md): header, key metrics, charts and the adapter allocation.
- [Wallet connect](./wallet-connect.md): injected wallet, positions, disconnect and the WalletConnect QR.
- [Vault deposit](./vault-deposit.md): the Supply form up to the Review dialog and its simulation.
- [Vault withdraw](./vault-withdraw.md): the Withdraw form up to the Review dialog and its simulation.
- [Vault V2 actions, Ethereum](./vault-v2-actions-ethereum.md) and [Base](./vault-v2-actions-base.md): supply,
  partial and max withdraw on each configured vault V2, up to the Review dialog.
- [Vault drawers](./vault-drawers.md): the Supply and Withdraw drawers on a phone.
- [Borrow markets](./borrow-markets.md): the Borrow table and its chain filter.
- [Market page](./market-page.md): a market's metrics, rate model, info and borrow form.
- [Market drawers](./market-drawers.md): the Borrow and Repay drawers on a phone.
- [Legal pages](./legal-pages.md): Terms of Use and Privacy Policy from the footer.
- [Theme toggle](./theme-toggle.md): light and dark mode from the footer.
- [Not found](./not-found.md): the 404 page, bad market URLs and the way home.
- [API routes](./api-routes.md): `/api/*`, `robots.txt`, `sitemap.xml` and the web manifest.

Not mapped yet: claiming Merkl rewards (the header's sparkles button) needs an address with
claimable rewards and would end in a signature; the other mobile drawers (below 1080px) are not driven.
