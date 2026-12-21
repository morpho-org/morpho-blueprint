# Legal pages

The footer links to the Terms of Use and the Privacy Policy, each a page of the configured legal
text.

## Sub-features

- `terms` opens `/terms` from the footer.
- `privacy` opens `/privacy` from the footer.

## How to get to it (user POV)

- Choose `Terms` or `Privacy` in the footer of any page.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes.

- **Terms.** On `/earn`, choose the footer's `Terms`. The URL is `/terms` and the heading reads
  `Terms of Use`.
- **Privacy.** On `/earn`, choose the footer's `Privacy`. The URL is `/privacy` and the heading
  reads `Privacy Policy`.
- **Proof.** Screenshots `01-terms.png`, `02-privacy.png`.

## Gotchas

- The template ships placeholder text ("Easily add your terms of use here!"); a deployment replaces
  it in `src/config/components/`.
- A deployment that leaves `compliance.termsOfUse` or `compliance.privacyPolicy` unset loses that
  footer link, and the page answers 404. The journey then fails on the missing link.
