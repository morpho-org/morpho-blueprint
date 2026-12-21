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
- **Read.** `Total Supply` shows a dollar amount, `Net Rate (1d)` a percentage,
  `Interest Rate Model` and `LLTV <n>%` render, and `Vault Allocation` shows.
- **Form.** The `Borrow` tab panel has at least two inputs (collateral and borrow).
- **Proof.** Screenshot `01-market-page.png`.

## Gotchas

- The first row is whichever market sorts first today; the journey asserts structure, not a
  specific market.
- Borrowing up to Review needs a wallet holding the market's collateral and is not driven yet.
