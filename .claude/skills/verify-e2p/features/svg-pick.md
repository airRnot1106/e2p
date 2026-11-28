# Inline SVG pick

The user hovers a shape inside an inline SVG icon. The picker highlights the whole `svg` element, not the path, and a click saves just the icon.

## Sub-features

- `svg-outermost` highlights the outermost `svg` when the mouse is over a path inside it.
- `svg-save` saves the icon alone as a one-page vector PDF.

## How to get to it (user POV)

- Press the toolbar button, hover the icon, and click.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Hover the path and click.** Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture svg-icon.html --hover 'svg path' --target 'svg'`. `picking.png` shows the highlight around the 96×96 icon, and the drive prints `PASS saved`.
- **Icon only.** The same command judges against the `svg`. `single-page-fit` reports a 112×120 page for a 96×96 target, `words-in-place` reports 0 words, and `graphics-match` passes, so the card text `アイコン付きカード` is not in the PDF.
- **Proof.** Keep the evidence directory. `pdf-raster.png` shows the blue square on the card's background inside the padding.

## Gotchas

- Do not press ArrowUp here. It moves to the card `div`, and the `--target 'svg'` no longer names what was saved.
- `text-selectable` passes trivially because the icon has no text. The proof that the card text stayed out is `graphics-match` and the 0 words.
