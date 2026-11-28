# Pick and save

The user starts e2p on a page, hovers an element, presses ArrowUp to move the highlight to its parent, and clicks. The extension downloads a one-page PDF of the highlighted element with selectable text and working links, and the page looks and behaves as before.

## Sub-features

- `pick-hover` highlights the element under the mouse with the overlay.
- `pick-up` moves the highlight to the parent on ArrowUp.
- `pick-down` moves the highlight back to the child it came from on ArrowDown.
- `save-download` downloads the highlighted element as a PDF on click.
- `save-policy` makes the PDF meet every policy clause against the element on screen.
- `save-restore` leaves the DOM as it was and removes the overlay.

## How to get to it (user POV)

- Press the e2p toolbar button. The skill calls the same function through `e2pStartSession`, because Playwright cannot press the toolbar button.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Hover, move up, and click.** Hover the heading of the first card, press ArrowUp once, and click. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture grid-flex.html --hover 'text="カード 1"' --up 1 --target 'section > div:nth-child(1)'`. `picking.png` shows the highlight around the whole first card, and the drive prints `PASS saved` and `PASS pdf-downloaded`.
- **Policy.** The same command judges `element.pdf`. All six clause lines print `PASS`: `text-selectable` counts 15 visible characters, `links-preserved` counts 1 external link (`https://example.com/card/1`), and `single-page-fit` reports a 308×168 page for a 292×144 card.
- **Page restored.** The same command prints `PASS dom-restored` and `PASS overlay-removed`. `after.png` shows the grid of six cards without a highlight.
- **Move down again.** Press ArrowUp twice and ArrowDown once to land on the card again. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture grid-flex.html --hover 'text="カード 1"' --up 2 --down 1 --target 'section > div:nth-child(1)'`. The verdict is the same as for `--up 1`.
- **Proof.** Keep the evidence directory from the last line of the first command. `verdict.txt` ends with `PASS`, and `element.pdf` opens as one page with the card only.

## Gotchas

- `text="カード 1"` needs the space. The fixture renders `カード 1`, and the PDF text reads `カード1` after whitespace is removed.
- Without `--up 1` the click saves the `strong` heading, not the card, and the `--target` above no longer names what was saved, so the policy fails.
- `text-selectable` does not fail on extra text in the PDF. Text from outside the target shows up as a `graphics-match` failure, and an extra link as a `links-preserved` failure.
- The download lands in Playwright's artifacts directory under a generated name, and the drive copies it to `element.pdf`. The file name built from the page title is covered by `test/file-name.test.ts`, not by this journey.
