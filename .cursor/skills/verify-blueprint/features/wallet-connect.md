# Wallet connect

Connect opens ConnectKit. A user picks an injected browser wallet or scans a WalletConnect QR code
with a phone wallet. Once connected, the header shows the shortened address and the Earn page shows
the user's deposits and positions; the account modal disconnects.

## Sub-features

- `connect-modal` opens the wallet list from the header's `Connect`.
- `connect-injected` connects an EIP-6963 injected wallet and shows its address in the header.
- `connected-positions` fills `Your deposits` and lists the user's vaults under `My positions`.
- `disconnect` returns the header to `Connect`.
- `walletconnect-qr` shows `Scan with Phone` with a QR code and copies a WalletConnect v2 pairing URI.

## How to get to it (user POV)

- Choose `Connect` in the header on any page.
- Choose `Review` in a Supply or Withdraw form while signed out.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes and the watch address is an EOA holding at least 0.01 USDC in Spark USDC on Base,
  read on chain before the journey connects; otherwise the journey is `inconclusive`.
- The browser context injects `scripts/watch-wallet.js`, announced as `Verify Watch Wallet`.

- **Wallet list.** On `/earn`, choose `Connect`. A dialog titled `Connect Wallet` lists
  `Verify Watch Wallet`, MetaMask, Coinbase Wallet and Other Wallets.
- **Connect.** Choose `Verify Watch Wallet`. The dialog closes and the header button reads the
  shortened address (`0x17...13aC` style).
- **Positions.** `Your deposits` shows a non-zero dollar amount. Choose the `My positions` tab;
  the `Spark USDC Vault` row shows the user's own deposit beside the vault's total. The step reads
  the `Your Deposits` and `Total Deposits` cells by their column header and reports them labelled
  (`{"your_deposits": "$37.10K", "total_deposits": "$28.15M", ...}`). It fails when
  Your Deposits is more than 1% off the Spark position read on chain, and when Total
  Deposits is more than 1% off Core REST's `/state` `total_assets`, scaled by the asset's
  decimals and multiplied by its price, read from the API the run uses.
- **Disconnect.** Choose the address button, then `Disconnect`. The header shows `Connect`.
- **QR.** Choose `Connect`, then `Other Wallets`. The dialog reads `Scan with Phone` and draws a QR
  code. Choose `Copy to Clipboard`; the clipboard holds `wc:<64 hex>@2?...relay-protocol=irn...`.
- **Proof.** Screenshots `01-connect-modal.png`, `02-connected-positions.png`,
  `03-walletconnect-qr.png`; the report keeps the wallet request log and a redacted pairing URI.

## Gotchas

- The QR needs `NEXT_PUBLIC_REOWN_PROJECT_ID` and network access to the WalletConnect relay. No
  phone scans it, so the journey proves the pairing offer, not a completed pairing.
- The watch wallet stands in for a real extension. It answers accounts, chain and permission
  requests itself, forwards reads to the app's `/api/rpc`, and rejects signing. It gives its address only
  once asked to connect: before that, the production site connected by itself while the journey was still
  using the popup.
- `connected-positions` reads Core REST user positions; a 429 or 5xx from Core REST fails it.
  When positions fail to load, `Your deposits` reads `$0.00` and `My positions` lists every vault
  with `-` deposits, so the step checks the amounts, not only that the row exists (a run on
  2026-12-17 passed the old check that way while the endpoint answered 500).
- Never record a row's text as evidence for a figure. The row text is the visible text, then the
  ARIA text, and NumberFlow cells draw their digits in a shadow root the visible text skips. With
  the internal API the plain-text Curator AUC cell comes first, so a 120-character excerpt showed
  SparkDAO's AUC ($588.59M) and cut before Total Deposits ($28.15M) (MORP-1871, 2026-12-17).
- ConnectKit warns that `metadata.url` differs from the page URL locally; that warning is expected.
