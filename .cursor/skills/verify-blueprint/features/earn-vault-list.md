# Earn vault list

The Earn page is the landing page: a table of the configured vaults with their asset, chain,
deposits, curator, exposure and APY, plus filters and a link from each row to its vault page.

## Sub-features

- `earn-landing` opens `/`, which redirects to `/earn` and shows the vault table and Total supplied.
- `earn-filter-chain` filters the table to one chain from `All Chains`.
- `earn-open-vault` opens a vault page from its row.

## How to get to it (user POV)

- Open the site root; it redirects to `/earn`.
- Choose `Earn` or the logo in the header from any page.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.

- **Landing.** Open `/`. The URL becomes `/earn`, the `Earn` heading shows, the table links every vault
  `src/config/index.ts` configures and does not hide, and `Total supplied` is at least the sum of the
  first page's `Total Deposits`. It is also within 1% of the sum, over the rows of every page, of Core
  REST's `total_assets` times the asset's price, so a total that is too high fails too.
- **Chain filter.** Choose `All Chains`, then the `Base` option, then press Escape. The URL gains
  `chains=Base`, every row subtitle ends in `• Base`, and the rows, over all pages, are exactly the
  Base rows of the unfiltered table.
- **Open a vault.** Choose the `Spark USDC Vault` row. The URL is
  `/earn/8453/0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A` and the heading reads `Spark USDC Vault`.
- **Proof.** `node .cursor/skills/verify-blueprint/scripts/verify-blueprint.mjs drive-all --features earn-vault-list`
  saves `01-earn-list.png`, `02-earn-filtered-base.png` and `03-vault-opened.png`.

## Gotchas

- `/earn` is prerendered at build time and revalidated every minute, so its numbers can lag the API
  by a minute.
- `Total supplied` also counts vaults the config hides (`isHidden`), which the table leaves out. None
  is hidden today; hiding one makes the total look too high.
- The configured vaults are read from the syntax tree of `supportedVaults` in `src/config/index.ts`.
  Keep each entry a literal address and protocol under a `[<chain>.id]` key: anything else fails the
  step with `cannot read ...` rather than going unchecked.
- The filter applies on selection. `Apply` (which only closes the list) and `Reset` render in the
  desktop popover and the mobile drawer alike.
- If the config drops the Base Spark USDC vault, the open-vault step fails; update the journey and
  this file together.
