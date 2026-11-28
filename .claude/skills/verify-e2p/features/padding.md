# Padding around the element

The saved page keeps 16 CSS px of the page background above the element and 8 CSS px on the other sides, so shadows and outlines that paint outside the border box survive (D5 in `docs/plan.md`). The paper is as wide as the viewport, so the side padding shrinks when the element leaves no room, and an element as wide as the viewport gets none.

## Sub-features

- `pad-default` adds 16 px at the top and 8 px on the right, bottom, and left.
- `pad-full-width` adds no horizontal padding to an element as wide as the viewport, and keeps its right edge on the page.
- `pad-judged` makes the policy expect the padding, and fail a page judged as if it had none.

## How to get to it (user POV)

- Save any element. The padding is not configurable.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Default padding.** Save the first card. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture grid-flex.html --hover 'text="カード 1"' --up 1 --target 'section > div:nth-child(1)'`. `single-page-fit` reports `308.00×168.00` for a `292.00×144.00` target with padding `16/8/8/8`, and `words-in-place` reports a max x error under 1 px after the shift.
- **Full width.** Save the header that spans the viewport, clicking near its top-left corner. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture full-bleed.html --hover header --position 4,4 --target header`. `single-page-fit` reports `1280.00×80.00` for a `1280.00×56.00` target with padding `16/0/8/0`, and `text-selectable` finds `右端のテキスト`.
- **Without the padding the judge fails.** Judge the first card as if the page had no padding. Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture grid-flex.html --hover 'text="カード 1"' --up 1 --target 'section > div:nth-child(1)' --no-padding`. `single-page-fit`, `words-in-place` (off by x 8, y about 16), and `graphics-match` print `FAIL`, and the drive exits 1. This run is expected to fail; it shows the padding is really there.
- **Proof.** Keep the evidence directories. `verdict.json` records the padding the judge expected, and `pdf-raster.png` shows the background band above the element.

## Gotchas

- The judge derives the side padding from the target's width and the 1280 px viewport, assuming the isolated element starts at the left edge of the paper. An element that isolation leaves away from the left edge shows up as an x error of up to 8 px in `words-in-place`. Report that as a finding, do not pass `--no-padding` to hide it.
- Hovering the centre of `header` lands on its text children. Use `--position 4,4` to hover the header itself.
