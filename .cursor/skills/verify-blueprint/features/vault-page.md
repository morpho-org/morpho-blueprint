# Vault page

A vault page shows one vault's header (asset, chain, curator), key metrics, its description,
deposit and APY charts with time ranges, and the markets it allocates to, each linking to its market
page.

## Sub-features

- `vault-header` shows the name, chain and curator.
- `vault-metrics` shows Total deposits, Available liquidity and Net APY (1d).
- `vault-charts` draws the Deposits and APY charts and switches their range (1W, 1M, 3M, All).
- `vault-allocation` lists allocated markets and opens one.

## How to get to it (user POV)

- Choose a row on `/earn`.
- Choose a vault in a market page's `Vault Allocation` table.
- Open `/earn/<chainId>/<vaultAddress>` directly.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes. The journey uses Steakhouse USDC on Ethereum
  (`/earn/1/0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB`).

- **Open.** Open the vault URL. The heading reads `Steakhouse USDC`, the page shows
  `Chain: Ethereum`, and `Total deposits`, `Available liquidity` and `Net APY (1d)` show.
  The step reports them labelled (`{"total_deposits": "$52.37M", ...}`) and fails when Total
  deposits is more than 1% off Core REST's `/state` `total_assets`, scaled by the asset's
  decimals and multiplied by its price, read from the API the run uses. It also fails when
  Available liquidity differs from `withdrawable_assets` by more than 1% of the deposits, or the
  APY from the one-day average by more than 0.1 point (with Merkl rewards, only when it is zero).
- **Charts and allocation.** The `Deposits` and `APY` headings each have a chart (`application`
  role), and the exposure table links to `/borrow/1/<marketId>` for every market where Core REST's
  `/allocations` has at least 1 USDC supplied. An idle market has no link.
- **Range.** Choose `1M` in the Deposits card. The chart's x axis labels change.
- **Follow a market.** Choose the first exposure row. The URL is `/borrow/1/<64-hex id>` and
  `Market Info` shows.
- **Proof.** Screenshots `01-vault-metrics.png`, `02-vault-page.png`, `03-vault-chart-1m.png`,
  `04-vault-to-market.png`.

## Gotchas

- Available liquidity can move by millions while the page is cached. When it differs from Core REST, the
  step reloads the page for up to 7 minutes and fails only if they still differ, so a wrong figure takes
  that long to fail.
- Signed-out, the Supply card still renders; deposit is proven in `vault-deposit`.
- The chart's x axis needs a moment after the click; the step waits for the labels to change, not
  for a fixed time.
- Deposits and APY history come from Core REST. A read that still fails after retries (a 429 or
  5xx) fails the whole vault read, so the page shows the error boundary; history that Core REST does
  not have hides the chart card, and the chart step fails.
