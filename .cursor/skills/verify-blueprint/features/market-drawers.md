# Market drawers

On a phone, a market page has no action card. A bar at the bottom of the screen has `Borrow` and
`Repay` buttons, and each opens a drawer with its form.

## Sub-features

- `market-borrow-drawer` opens the borrow form under the title `Borrow`.
- `market-repay-drawer` opens the repay form under the title `Repay`.

## How to get to it (user POV)

- Open a market page on a screen narrower than 1080px and choose `Borrow`, or `Repay` with a position in
  the market.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.
- A market on the first page of `/borrow` has a borrower on Core REST (`/borrow-positions`); otherwise the
  journey is `inconclusive`. That borrower is this journey's own watch address: `--watch-address` does not
  apply, and the first step names it.

- **Connect.** At 390x844, open the market page and connect the borrower through the watch wallet.
- **Borrow.** Choose `Borrow`. A drawer opens, its title reads `Borrow` and its inputs are `Add <collateral>`
  and `Borrow <loan token>`, with the symbols from Core REST. Choose `Close`.
- **Repay.** Choose `Repay`. A drawer opens, its title reads `Repay` and its inputs are `Repay <loan token>`
  and `Withdraw <collateral>`. Choose `Close`.
- **No signing.** The wallet log has no signing request.
- **Proof.** Screenshots `01-borrow-drawer.png`, `02-repay-drawer.png`.

## Gotchas

- `Repay` is disabled until the connected wallet's position in this market has loaded, so a failure to
  load positions shows as a timeout on the Repay step.
- Only the title and the input labels are checked: no amount is typed.
