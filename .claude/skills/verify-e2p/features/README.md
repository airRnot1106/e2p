# e2p verification map

This directory is the maintained source for verifying the user-facing behavior of the e2p extension. Read this index before driving, then use the matching feature file as the recipe.

## Baseline preconditions

- Run every command from the repository root, with `V=.claude/skills/verify-e2p/scripts`.
- Launch with `$V/launch.ts`, and wait for the `READY` line.
- Run `$V/doctor.ts` and require `HEALTHY`, including `build-current` and `extension`.
- Prefix every drive that judges a PDF with `nix shell nixpkgs#qpdf -c` when doctor reports qpdf missing.
- Never drive an instance that this verification run did not launch.

## Driving conventions

- Start every recipe from a fresh tab. `drive.ts` opens one per journey and closes older tabs on the same fixture URL.
- Start the session only through `drive.ts`, which calls `e2pStartSession` with the tab's id. That is the function the toolbar button calls.
- Pick with the mouse and the keys. Name the hovered element with a `text="…"` selector where the fixture has unique text.
- Treat every command as literal. Keep quoted selectors unchanged, including the space in `カード 1`.
- Pass `--target` with the CSS selector of the element the journey should save, so the PDF is judged against that element on screen.

## Proof and skip reporting

- A journey is proven when the drive prints `PASS <journey> <fixture>` and exits 0.
- Keep the evidence directory the drive prints. It holds `before.png`, `picking.png`, `after.png`, the DOM on both sides, `report.json`, and for saves `element.pdf` and `verdict.txt`.
- Quote the failing check lines and the evidence path for a journey that fails.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a journey as verified through a different fixture or a different key sequence than its recipe names.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with drive.ts` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Pick and save](./pick-and-save.md) covers hovering, moving to the parent with ArrowUp, clicking, the download, and the policy verdict.
- [Cancel with Esc](./cancel-with-esc.md) covers ending the picker without a download and leaving the page as it was.
- [Cancel with the toolbar button](./toolbar-cancel.md) covers pressing the toolbar button again while picking, with the same end state as Esc.
- [Picker hint](./hint.md) covers the hint pill in the picker, its corner, and its absence from the PDF.
- [Scroll position restored](./scroll-restored.md) covers saving below the fold and inside a scrolled container without moving either.
- [Inline SVG pick](./svg-pick.md) covers picking a path inside an inline SVG and saving the whole SVG.
- [Padding around the element](./padding.md) covers the 16 px top and 8 px side padding and how it shrinks at the viewport edge.
- [Element sized by the viewport height](./viewport-height.md) covers saving an element whose child takes its height from `vh`, which printing would otherwise stretch past one page.
- [Element taller than Chrome prints](./very-tall.md) covers saving an element taller than Chrome's paper limit as one page of its on-screen size.

## Other fixtures

`fixtures/` also holds the oracle's synthetic pages (`canvas`, `dark`, `fixed-header`, `fixed-sticky`, `float-right`, `iframe-cross`, `lazy-img`, `print-css`, `responsive`, `shadow`, `tall`, `video`). Each marks its target with `data-e2p-target`, and some list required tokens in `data-e2p-must` or a limit override in an `e2p-fuzzy` meta tag. Any of them can be saved with the `save` journey and `--target '[data-e2p-target]'`. For example, `iframe-cross.html` with `--hover '[data-e2p-target] > p' --up 1` saves the element that holds a frame from the second origin.
