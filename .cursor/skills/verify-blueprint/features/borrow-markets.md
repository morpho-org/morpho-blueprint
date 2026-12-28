# Borrow markets

The Borrow page lists the markets behind the configured vaults with collateral and loan assets,
the user's borrows and LTV, and the net borrow rate, plus filters by chain, collateral and loan
asset.

## Sub-features

- `borrow-landing` shows the table and Total borrowed.
- `borrow-filter-chain` filters the table to one chain.

## How to get to it (user POV)

- Choose `Borrow` in the header.
- Open `/borrow`.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.

- **Open.** On `/earn`, choose the header's `Borrow` link. The URL is `/borrow`, the `Borrow`
  heading shows, the table has market links and `Total borrowed` is within 1% of the sum, over the
  rows of every page, of Core REST's `total_borrow_assets` times the loan token's price. It fails
  when it is too low or too high.
- **Chain filter.** Choose `All Chains`, then `Base`, then press Escape. The URL gains
  `chains=Base`, every row links to `/borrow/8453/...`, and the rows, over all pages, are exactly the
  Base rows of the unfiltered table.
- **Proof.** Screenshots `01-borrow-list.png`, `02-borrow-filtered-base.png`.

## Gotchas

- The table lists only markets the configured vaults allocate to, so it changes when curators
  reallocate. That market list is cached for a day (`getSupportedMarketIds`), so a reallocation can
  take up to a day to show.
- The total check reads Core REST twice per market and twice per loan token, about 225 reads and 6
  seconds for 95 markets.
- `/borrow` is prerendered and revalidated every minute.
