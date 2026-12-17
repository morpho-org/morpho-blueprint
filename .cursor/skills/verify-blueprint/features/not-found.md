# Not found

An unknown path answers 404 with a `Page not found` page and a `Return Home` link.

## Sub-features

- `not-found-page` answers 404 with the page.
- `not-found-home` returns home.

## How to get to it (user POV)

- Follow a broken link or type an unknown URL.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.

- **Unknown path.** Open `/this-page-does-not-exist`. HTTP status 404 and the heading reads
  `Page not found`.
- **Home.** Choose `Return Home`. The app lands on `/earn`.
- **Proof.** Screenshot `01-not-found.png`.

## Gotchas

- `Return Home` links to `/`, which redirects to `/earn`.
