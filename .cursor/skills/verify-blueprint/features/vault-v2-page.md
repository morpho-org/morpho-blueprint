# Vault V2 page

A vault V2 page has the same header, key metrics and charts as a vault V1 page, then its own content:
an `Allocation` table with one row per adapter, and the vault's fees and roles. It reads other Core REST routes
than a V1 page, so a V1 pass says nothing about it.

## Sub-features

- `vault-v2-header` shows the name, chain and curator.
- `vault-v2-metrics` shows Total deposits and Net APY (1d).
- `vault-v2-charts` draws the Deposits and APY charts.
- `vault-v2-allocation` lists the adapters with their allocation in dollars and percent.

## How to get to it (user POV)

- Choose a vault V2 row on `/earn`.
- Open `/earn/<chainId>/<vaultAddress>` directly.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes. The journey uses Steakhouse High Yield USDC on Ethereum
  (`/earn/1/0xbeeff2C5bF38f90e3482a8b19F12E5a6D2FCa757`), one of the two vaults with
  `Erc4626VaultProtocol.MorphoV2` in `src/config/index.ts`.

- **Open.** Open the vault URL. The heading reads `Steakhouse High Yield USDC` and the page shows
  `Chain: Ethereum`. The step fails when `Total deposits` is more than 1% off Core REST's
  `/v1/vaults-v2/.../state` `total_assets` times the asset's price, or `Net APY (1d)` more than 0.1
  point off the one-day average (with Merkl rewards, only when it is zero).
- **Charts and allocation.** The `Deposits` and `APY` headings each have a chart (`application`
  role). The `Allocation` table has exactly one row per adapter in Core REST's `/allocations`, each with
  the adapter's `real_assets` in dollars and its share of the total, within 1% of the vault's deposits.
  A market adapter's row reads `Morpho Market Adapter`.
- **Proof.** Screenshots `01-vault-v2-metrics.png`, `02-vault-v2-allocation.png`.

## Gotchas

- `Available liquidity` is not checked. On a vault V2 the app shows the total deposits there
  (`extractVaultLiquidity`), not Core REST's `withdrawable_assets`, so a check against the source would
  fail today. Add one when the app reads `withdrawable_assets`.
- The chart headlines, the fees and the roles are not checked against their source.
- The page's Total deposits is the sum of the adapters' `real_assets` and the idle assets, not
  `total_assets` itself; the two agree to well under 1%.
- An adapter kind the app does not know, such as `midnight`, shows as `Vault Adapter` under `Other`.
- The rows have no link unless the adapter wraps a vault V1, so the journey finds them by their four cells.
- If the config drops this vault, update the journey and this file together.
