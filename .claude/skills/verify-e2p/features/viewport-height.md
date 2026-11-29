# Element sized by the viewport height

The user saves an element that holds a box whose height comes from `vh`, such as a cover page centered in `min-height: 100vh`. Printing resolves `vh` against the paper, which is as tall as the element, so without care the box grows on paper, the print spills onto a second page, and every reprint with more height grows it again. The extension keeps each box at the height it has on screen, so the save succeeds with one page that matches the screen.

## Sub-features

- `vh-one-page` saves an element with a viewport-sized child as one page.
- `vh-in-place` keeps the child at its on-screen height, so the words below it stay where the screen shows them.
- `vh-margins` leaves block layout as it was, so a last child's bottom margin still collapses through its wrapper.
- `vh-restored` leaves no inline style behind on the page after the save.

## How to get to it (user POV)

- Press the toolbar button, hover the title inside the cover, press ArrowUp twice to reach the `article`, and click.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Save the article.** Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture viewport-height.html --hover 'text="大扉のタイトル"' --up 2 --target article`. The drive prints `PASS saved` and `PASS pdf-downloaded`.
- **One page that matches the screen.** The same command judges `element.pdf`. `single-page-fit` reports a 656×1129 page for a 640×1105 target, and `words-in-place` reports 5 words with a max y excess under 1 px.
- **Margins unchanged.** The same `words-in-place` line covers `下マージンの相殺の後に続く段落`, which sits after a wrapper whose last paragraph's bottom margin collapses through it. Freezing `height` as well stops that collapse and moves the words after the wrapper up; on that build `words-in-place` failed with `扉の下に続く本文` off by y 31.78.
- **Page restored.** The same command prints `PASS dom-restored`, so no `style` attribute is left on the article or its children.
- **Proof.** Keep the evidence directory. Before the fix, the same command printed `FAIL saved` with `{"kind":"page-count-mismatch","pages":2}`.

## Gotchas

- The cover uses `min-height: max(360px, 100vh - 500px)`, not `100vh`. The judge takes the screen side in a separate tab whose viewport height differs from the driven tab's, so a box that follows the viewport on screen would differ between the two tabs and fail `single-page-fit` for a reason unrelated to the extension. The `max()` keeps the cover at 360 px on screen for any viewport up to 860 px tall, and still lets it grow on paper, which is about 1000 px tall.
- The extension freezes `min-height` and `max-height` only, from the computed `height`. Do not judge a change that also pins `height` by `single-page-fit` alone: the page size stays right while the words below a collapsing margin move, and only `words-in-place` catches it.
- Real pages that hit this bug use plain `100vh`, as O'Reilly's reader does for a book's title pages. Verify those by hand in a browser; the fixture reproduces the mechanism, not that exact rule.
