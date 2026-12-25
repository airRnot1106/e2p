# Element taller than Chrome prints

The user saves a very tall element, such as a whole book chapter. Chrome refuses to print paper taller than 65535 pt, which is 87380 CSS px, and answers `Printing failed`. The paper is as tall as the element plus its padding, and the extension prints paper above 80000 CSS px at a smaller scale and enlarges the page afterwards, so the save succeeds with one page of the element's on-screen size.

## Sub-features

- `very-tall-one-page` saves an element taller than the paper limit as one page of its on-screen size.
- `very-tall-in-place` keeps words and links at their on-screen positions down to the bottom of the element.
- `very-tall-layout` lays the element out at the window's width, as an unscaled print does.
- `very-tall-jump` keeps a link that jumps within the element pointing at its target.
- `very-tall-refused` ends with a `too-tall` error when the paper would need a scale below 0.1, which is at about 800000 CSS px.

## How to get to it (user POV)

- Press the toolbar button, hover the heading of the article, press ArrowUp once to reach the `article`, and click.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`.
- qpdf is on PATH, or the command runs under `nix shell nixpkgs#qpdf -c`.

- **Save the article.** Run `nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture very-tall.html --hover 'text="とても長い記事"' --up 1 --target article`. The drive prints `PASS saved` and `PASS pdf-downloaded`.
- **One page of the on-screen size.** The same command judges `element.pdf`. `single-page-fit` reports a 530×90381 page for a 514×90357 target.
- **Words and links in place.** The same command prints `words-in-place` with 22 words and a max y excess under 1 px, and `links-preserved` with 2 external links. The last paragraph and its link sit below 90000 px, so they prove the bottom of the page.
- **Proof.** Keep the evidence directory. Without the scaling, the same command printed `FAIL saved` with `{"kind":"unexpected","message":"Error: {\"code\":-32000,\"message\":\"Printing failed\"}"}`.

## Gotchas

- `very-tall-refused` has no fixture. `test/paper.test.ts` covers the height at which the extension refuses.
- The policy does not judge `very-tall-layout` or `very-tall-jump`. `test/paper.test.ts` covers the paper width, which Chrome would otherwise round and lay out up to 11 px wider than a 1280 px window. `test/enlarge.test.ts` covers the destination of the fixture's `末尾へ` link, which Chrome writes at the printed page's height minus the unscaled offset.
- The judge takes the screen side of a target taller than 8192 CSS px in tiles. A single Chromium screenshot repeats its first 16384 device px, and `graphics-match` then fails with a worst band near 0.07 although the PDF is right.
- The paper limit is Chromium's and was measured on 158.0.8127.18 as 87380 CSS px passing and 87381 failing, for paper 640, 1280, and 2560 px wide. The bundled headless shell has no such limit, so a probe must use the full Chromium that launch starts.
