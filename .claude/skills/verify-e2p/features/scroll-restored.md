# Scroll position restored

The user scrolls down a long page, or inside a scrolled container, and saves an element there. Isolation for printing changes the layout for a moment, and afterwards the page is scrolled to exactly where the user left it.

## Sub-features

- `scroll-window` restores the window scroll after saving an element below the fold.
- `scroll-container` restores the scroll of an overflow container after saving an element inside it.
- `scroll-pdf` saves the scrolled-to element correctly, judged by the policy.

## How to get to it (user POV)

- Scroll the page or a container until the element is visible, press the toolbar button, pick, and click.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Below the fold.** Scroll to the lower card, hover its heading, press ArrowUp once, and click. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture scrolled.html --scroll-to 'text="下のカード"' --hover 'text="下のカード"' --up 1 --target '.card'`. `PASS scroll-restored` prints the same non-zero `y` before and after, about 1673, and every policy clause passes.
- **Inside a container.** Scroll the `main` container to the inner card and save it the same way. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture inner-scroll.html --scroll-to 'text="内側のカード"' --hover 'text="内側のカード"' --up 1 --target '.card'`. `PASS scroll-restored` lists `body:nth-child(2) > main:nth-child(1)` with the same non-zero `top` before and after, and every policy clause passes.
- **Proof.** Keep both evidence directories. In each, `before.png` and `after.png` show the same part of the page, and `report.json` has equal `scrollBefore` and `scrollAfter`.

## Gotchas

- Without `--scroll-to` both journeys start at the top, the scroll is 0 on both sides, and `scroll-restored` passes without proving anything. Check that the recorded scroll is non-zero.
- `scrolled.html` has a 2000 px spacer above and below the card. The exact `y` depends on the viewport height, so compare before against after, not against a fixed number.
