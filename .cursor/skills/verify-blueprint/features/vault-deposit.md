# Vault deposit

A connected user enters an amount in a vault's Supply form, sees the position change preview, and
chooses Review: the app builds the transaction steps, simulates them against the chain and opens a
Review dialog with the summary and a Supply button that would start signing.

## Sub-features

- `supply-available` shows the wallet's balance of the vault asset.
- `supply-preview` previews the supplied position before and after.
- `supply-review` simulates and opens the Review dialog.
- `supply-no-sign` leaves the dialog without any signing request.

## How to get to it (user POV)

- Open a vault page, connect a wallet, use the `Supply` tab of the action card (desktop) or the
  `Supply` button's drawer (mobile).

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes, including `rpc-batch-base`.
- The watch address is an EOA holding at least 100 USDC and 0.001 ETH on Base, read on chain
  before the journey connects; otherwise the journey is `inconclusive`. The journey uses
  `Spark USDC Vault` (`/earn/8453/0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A`).

- **Connect.** Open the vault and connect `Verify Watch Wallet`. The Supply panel shows
  `Available: <balance>` of at least 100; less fails, since the address holds at least 100 on chain.
- **Amount.** Type `100` into `Supply USDC`. The button changes from `Enter an amount` to
  `Review` and the panel shows `Supplied <before> <after>`.
- **Review.** Choose `Review`; the button reads `Simulating`. A dialog named `Review` shows
  `Supply USDC 100.00` and a `Supply` button.
- **No signing.** Press Escape. The dialog closes; the wallet log has no signing request.
- **Proof.** Screenshots `01-supply-form.png`, `02-supply-review.png`.

## Gotchas

- Never choose the dialog's `Supply` button: it starts the signing flow. The watch wallet would
  reject it, and the journey would fail.
- The simulation reads chain state through `/api/rpc/8453` in batches of up to 32 calls. A
  provider that refuses large batches makes Review fail with `An unknown error occurred`.
- Mainnet batches fail locally (checked 2026-12-17): the Development `MAINNET_RPC_URL_1` is a free
  dRPC key that rejects batches larger than 3, and with the Preview variables a batch of 8 answers
  500. Mainnet has no `_2` fallback in `src/config/index.ts`, so the same journey on a mainnet
  vault fails locally. That is why the journey uses a Base vault;
  `doctor` reports the mainnet limit as a warning.
- If the watch address spends its USDC, the on-chain check makes the journey `inconclusive`; pass a
  different `--watch-address`.
