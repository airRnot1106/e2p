# Picker hint

While the picker is showing, a small pill reads "Click to save · ↑ ↓ to change the selection · Esc or the toolbar button to cancel". It lives in the picker's closed shadow root, sits in the bottom-right corner, and moves to the top-left corner when the pointer or the highlighted element comes near. It never takes the page's clicks and is removed with the overlay before isolation, so it never appears in the saved PDF.

## Sub-features

- `hint-shown` shows the hint text inside the picker's shadow root while picking.
- `hint-corner` keeps the hint out of the way of the pointer and the highlight.
- `hint-absent` keeps the hint out of the saved PDF.

## How to get to it (user POV)

- Press the e2p toolbar button and look at the bottom-right corner of the page.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Hint while picking.** Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture grid-flex.html --hover 'text="カード 1"' --up 1 --target 'section > div:nth-child(1)'`. `picking.png` shows the pill in the bottom-right corner, and the drive prints `PASS hint-shown`. Every journey prints this check.
- **Hint not saved.** The same command prints `PASS hint-absent`, and `text-selectable` and `graphics-match` still print `PASS`.
- **Proof.** Keep the evidence directory from the last line. `picking.png` shows the hint and `element.pdf` does not.

## Gotchas

- The shadow root is closed, so page scripts and Playwright locators cannot see the hint. `hint-shown` reads the DOM through CDP `DOM.getDocument` with `pierce: true`.
- The corner choice is a pure function of the pointer, the highlight rect, the hint size, and the viewport size, covered by `test/hint.test.ts`. No journey here drives the pointer into the bottom-right corner.
- `hint-absent` compares the PDF text with the hint after removing whitespace. Graphics from the hint would show up as a `graphics-match` failure instead.
