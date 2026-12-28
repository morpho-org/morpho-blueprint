# Not found

An unknown path, an unknown market or a malformed market URL answers 404 with a `Page not found` page and a `Return Home` link.

## Sub-features

- `not-found-page` answers 404 with the page.
- `not-found-market` answers 404 with the page for a market URL that names no market.
- `not-found-home` returns home.

## How to get to it (user POV)

- Follow a broken link or type an unknown URL.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.

- **Unknown path.** Open `/this-page-does-not-exist`. HTTP status 404 and the heading reads
  `Page not found`.
- **Bad market URLs.** Open `/borrow/1/<id>` with a random market id, then the same id cut short and made
  too long, and the id on chain `999999` and on chain `abc`. Each answers HTTP 404 with the heading
  `Page not found`. A failure lists every URL kind that answered something else.
- **Home.** Choose `Return Home`. The app lands on `/earn`.
- **Proof.** Screenshots `01-not-found.png`, `02-bad-market-url.png`.

## Gotchas

- The market id is random on every run because Next caches rendered pages by URL: with a fixed id, a page
  rendered earlier could answer instead.
- `Return Home` links to `/`, which redirects to `/earn`.
