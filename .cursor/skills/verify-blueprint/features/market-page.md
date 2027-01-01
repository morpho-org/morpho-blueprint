# Market page

A market page shows one market's key metrics, asset charts, borrow APY, the vaults that supply it,
its interest rate model and market parameters, and the action card to supply collateral and borrow.

## Sub-features

- `market-metrics` shows Total Supply, Available to Borrow and Net Rate (1d).
- `market-irm` shows the interest rate model in its own card.
- `market-info` shows LLTV, liquidation penalty, oracle and assets.
- `market-allocation` lists the vaults supplying the market.
- `market-borrow-form` offers collateral and borrow inputs.

## How to get to it (user POV)

- Choose a row on `/borrow`.
- Choose a market in a vault page's exposure table.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.

- **Open.** On `/borrow`, choose the first row. The URL is `/borrow/<chainId>/<64-hex id>`.
- **Read.** Four figures match Core REST's reads of the same market: `Total Supply` within 1%,
  `Available to Borrow` the market's own liquidity, plus what the Public Allocator can move in when
  `/public-allocator-vaults` lists a vault to take it from, to 1% of the market's supply plus the figure's own rounding, `Net Rate (1d)` within 0.1 point of the 24h borrow average, and `LLTV`.
  `Interest Rate Model` and `Vault Allocation` show.
- **Form.** The `Borrow` tab panel has at least two inputs (collateral and borrow).
- **Proof.** Screenshot `01-market-page.png`.

## Gotchas

- The first row is whichever market sorts first today, often a tiny one, so the journey names no
  market: it reads the expected figures for the one it opened.
- The Public Allocator can bring $1M to a market that holds $172, and the page rounds $999,7xx to $10. Without the
  rounding, 1% of that supply ($1.72) fails a correct figure.
- The loan token's price also moves while the page is cached, by about $30 to $60 on that $1M. When the figure differs
  from Core REST, the step reloads the page for up to 7 minutes and fails only if they still differ, so a wrong figure
  takes that long to fail.
- When the market has Merkl rewards (a sparkles icon beside the rate), the shown rate includes them
  and Core REST does not, so the journey only checks that it is not zero.
- Borrowing up to Review needs a wallet holding the market's collateral and is not driven yet.
