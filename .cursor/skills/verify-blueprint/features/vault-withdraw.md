# Vault withdraw

A connected user with a vault position opens the Withdraw tab, enters an amount, sees the lower
position preview and chooses Review: the app simulates the withdrawal and opens a Review dialog with
a Withdraw button that would start signing.

## Sub-features

- `withdraw-enabled` enables the Withdraw tab only when the user holds a position.
- `withdraw-preview` previews the supplied position before and after.
- `withdraw-review` simulates and opens the Review dialog.
- `withdraw-no-sign` leaves the dialog without any signing request.

## How to get to it (user POV)

- Open a vault page where you hold a position, connect, choose the `Withdraw` tab (desktop) or the
  `Withdraw` button (mobile).

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes, including `rpc-batch-base`.
- The watch address is an EOA holding 50 to 9,800 USDC in `Spark USDC Vault` and 0.001 ETH on Base,
  read on chain before the journey connects; otherwise the journey is `inconclusive`.

- **Tab.** Open the vault and connect. The `Withdraw` tab becomes enabled; choose it. The panel
  shows `Available: <position>`, within 1% of the position read on chain.
- **Amount.** Type `50` into `Withdraw USDC`. `Review` appears and the panel shows
  `Supplied <before> <after>`: before is the position read on chain, after is 50 lower, to the cent.
- **Review.** Choose `Review`. A dialog named `Review` shows `Withdraw USDC 50.00` and a `Withdraw`
  button.
- **No signing.** Press Escape. The dialog closes; the wallet log has no signing request.
- **Proof.** Screenshots `01-withdraw-form.png`, `02-withdraw-review.png`.

## Gotchas

- The Withdraw tab latches enabled once a position loads; with no position it stays disabled with a
  tooltip. The tab reads the position from Core REST (`/api/account/<address>/vault-positions`),
  not from the chain: the on-chain check has confirmed the position, so a disabled tab means that
  route failed or Core REST lags the chain. Check the route before blaming the build.
- The same RPC batch limits as `vault-deposit` apply.
- `Available` and `Max` stop at what the vault can pay out right now, and a larger amount shows
  `Amount exceeds available liquidity.` Spark USDC usually holds far more than the watch address, so
  this journey doesn't reach that limit: `test/unit/vault-withdraw-form.test.ts` does.
- Never choose the dialog's `Withdraw` button.
