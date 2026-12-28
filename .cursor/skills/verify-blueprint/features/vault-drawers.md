# Vault drawers

On a phone, a vault page has no action card. A bar at the bottom of the screen has `Supply` and
`Withdraw` buttons, and each opens a drawer with its form.

## Sub-features

- `vault-supply-drawer` opens the supply form under the title `Supply`.
- `vault-withdraw-drawer` opens the withdraw form under the title `Withdraw`.

## How to get to it (user POV)

- Open a vault page on a screen narrower than 1080px and choose `Supply`, or `Withdraw` with a position in
  the vault.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.
- The watch address is an EOA holding at least 0.01 USDC in `Spark USDC Vault` on Base, read on chain
  before the journey connects; otherwise the journey is `inconclusive`.

- **Connect.** At 390x844, open `Spark USDC Vault` and connect the watch wallet.
- **Supply.** Choose `Supply`. A drawer opens, its title reads `Supply` and its only input is
  `Supply USDC`. Choose `Close`.
- **Withdraw.** Choose `Withdraw`. A drawer opens, its title reads `Withdraw` and its only input is
  `Withdraw USDC`. Choose `Close`.
- **No signing.** The wallet log has no signing request.
- **Proof.** Screenshots `01-supply-drawer.png`, `02-withdraw-drawer.png`.

## Gotchas

- `Withdraw` is disabled until the position has loaded, so a failure to load positions shows as a timeout
  on the Withdraw step.
- Only the title and the input labels are checked. The forms themselves are the desktop ones, driven by
  `vault-deposit` and `vault-withdraw`.
