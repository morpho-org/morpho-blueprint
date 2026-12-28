# Vault V2 actions (Ethereum)

A connected user supplies to a vault V2 and withdraws part or all of a position. The app reads every
adapter the vault holds to build the transactions, so an adapter the installed SDK does not know breaks
these actions while the vault page still renders.

## Sub-features

- `v2-supply-review` builds a supply and opens the Review dialog.
- `v2-withdraw-review` builds a partial withdrawal and opens the Review dialog.
- `v2-max-withdraw-review` builds a withdrawal of the whole position and opens the Review dialog.
- `v2-no-sign` leaves each dialog without any signing request.

## How to get to it (user POV)

- Open a vault V2 page, connect, and use the `Supply` or `Withdraw` tab of the action card.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes. The journey uses `Steakhouse High Yield USDC` on Ethereum (`STEAKHOUSE_HIGH_YIELD_V2` in `scripts/journeys.mjs`).
- One of the vault's first 1,000 depositors on Core REST is an EOA holding 10 USDC and 20 to 9,900 USDC
  in the vault, read on chain through `/api/rpc`; otherwise the journey is `inconclusive`. It is this
  journey's own watch address: `--watch-address` does not apply. The report has it under `watchWallet`.

- **Supply.** Type `10` into `Supply USDC`. The preview is the position held on chain, then 10 more.
  `Review` opens a dialog with `Supply USDC 10.00`.
- **Withdraw part.** On the `Withdraw` tab, type `10`. The preview goes down by 10. `Review` opens a
  dialog with `Withdraw USDC 10.00`.
- **Withdraw all.** Choose `Max`. The preview goes to 0. `Review` opens a dialog with the whole position.
- **No signing.** Press Escape after each. The wallet log has no signing request.
- **Proof.** Screenshots `01-supply-review.png`, `02-partial-withdraw-review.png`,
  `03-max-withdraw-review.png`.

## Gotchas

- `An unknown error occurred` under `Review` means the app could not build the transactions. In December
  2026 both vaults V2 gained a Midnight adapter, which morpho-sdk 9.1.0 could not read.
- Review builds the transactions but does not execute them: the fork tests in
  `test/unit/actions/vaultV2MidnightAdapter.test.ts` do.
- Never choose the dialog's `Supply` or `Withdraw` button.
- If the config drops this vault, update the journey and this file together.
