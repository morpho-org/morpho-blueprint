# Theme toggle

With `enableDarkModeToggle` on, the footer has a sun/moon button that switches the whole app
between light and dark, and the choice survives a reload.

## Sub-features

- `theme-switch` flips the theme.
- `theme-persist` keeps it after a reload.

## How to get to it (user POV)

- Choose the sun/moon button at the end of the footer.

## Driving it with verify-blueprint

Preconditions:

- `doctor` passes and `APP_CONFIG.featureFlags.enableDarkModeToggle` is true.

- **Switch.** On `/earn`, choose the footer's last button. The `<html>` element gains or loses the
  `dark` class and the page background changes color.
- **Persist.** Reload. The class is unchanged.
- **Proof.** Screenshot `01-theme-toggled.png`.

## Gotchas

- The button has no accessible name; the journey takes the last button in the footer.
- The starting theme follows the browser's color scheme; the journey asserts a flip, not a value.
