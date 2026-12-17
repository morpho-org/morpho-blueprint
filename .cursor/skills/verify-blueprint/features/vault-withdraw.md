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
- The watch address is an EOA holding at least 50 USDC in `Spark USDC Vault` and 0.001 ETH on Base,
  read on chain before the journey connects; otherwise the journey is `inconclusive`.

- **Tab.** Open the vault and connect. The `Withdraw` tab becomes enabled; choose it. The panel
  shows `Available: <position>` of at least 50.
- **Amount.** Type `50` into `Withdraw USDC`. `Review` appears and the panel shows
  `Supplied <before> <after>`.
- **Review.** Choose `Review`. A dialog named `Review` shows `Withdraw USDC 50.00` and a `Withdraw`
  button.
- **No signing.** Press Escape. The dialog closes; the wallet log has no signing request.
- **Proof.** Screenshots `01-withdraw-form.png`, `02-withdraw-review.png`.

## Gotchas

- The Withdraw tab latches enabled once a position loads; with no position it stays disabled with a
  tooltip. The on-chain check has already confirmed a position, so a disabled tab fails the journey.
- The same RPC batch limits as `vault-deposit` apply.
- Never choose the dialog's `Withdraw` button.
