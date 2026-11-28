# Spike report: saving an element as a PDF

e2p is a Chrome extension (MV3) that saves an element the user picks as a vector PDF with selectable text. This report records the questions settled by experiment before implementation, and the evidence for each answer.

The throwaway prototype lived in `prototype/`, which is not committed. Paths below that start with `prototype/` refer to that local directory. Measurements were taken on 2026-11-28 with Chromium 158.0.8127.18 bundled with Playwright 1.65.0, on macOS.

## Oracle

`prototype/oracle.mjs` judges one PDF from three angles.

| Angle | How it is measured | Proposed pass criterion |
| --- | --- | --- |
| Text | Compare `pdftotext` output with the element's `innerText` after NFKC normalization and whitespace removal. `tokenCoverage` is the share of whitespace-separated words that appear in the PDF | 1.0 for synthetic fixtures, and 0.95 or more for real sites |
| Visual | Compare the PDF rasterized with `pdftoppm -r 192` against `locator.screenshot` (DPR 2). Align each 128-pixel band within ±4 pixels, then sum the share of differing pixels reported by pixelmatch (threshold 0.1) | 0.02 or less overall, and 0.06 or less for the worst band |
| Structure | `qpdf --check`, page count from `pdfinfo`, `/URI` annotations | qpdf reports no errors or warnings, and the fit policy produces one page |

### Basis for the thresholds

All numbers are band-aligned differences recorded in `prototype/out/visual-banded.tsv`.

- **Correct PDFs**
  - Synthetic fixtures scored 0.0005 to 0.0036.
  - The cross-origin iframe alone scored 0.0168, because the iframe content is offset by 1 to 2 pixels.
  - On real sites, printing with screen styles scored 0.0016 on GitHub and 0.0118 on Wikipedia.
- **Defective PDFs**
  - Responsive layout collapsed at print width: 0.9699
  - Shadow DOM content pushed onto page 2: 0.0596
  - GitHub rendered by the clone approach: 0.0923
  - Wikipedia with its print stylesheet applied: 0.0374
- **The boundary**
  - The largest correct value is 0.0168 and the smallest defective value is 0.0374. The threshold 0.02 lies between them.
  - The margin on the correct side is only 1.2×.
- **Run-to-run variation**
  - Three separate runs produced the same PDFs, and synthetic fixture values matched to four decimal places (measured).
  - Variation across machines and font environments was not measured.
- **Where the residual difference comes from**
  - On correct PDFs it is mostly text anti-aliasing. In the diff images, the yellow anti-aliasing pixels cluster on glyph outlines.
  - When the element sits at fractional coordinates, the whole image shifts by 1 to 2 pixels. Without alignment Wikipedia scored 0.0599, and with per-band alignment it scored 0.0118.

### Observation errors fixed while building the oracle

- **Bleed into the reference image.** The page's fixed header appeared in the reference screenshot on MDN. The oracle now takes the reference after hiding everything except the target on screen.
- **Paper height measured from the on-screen bounding box.** At print time, child margins collapsed outside the target and pushed canvas and similar content onto page 2. The lab now measures paper height in the print layout and aligns the target's border box to the page origin.
- **Order-sensitive text check.** A 20-character sliding window dropped Wikipedia to 0.333 because table reading order differs between the PDF and the DOM. The oracle uses the order-independent `tokenCoverage` instead.
- **Link counting.** The number of `a[href]` elements and `/URI` annotations do not match, because of in-page links and duplicates. Wikipedia has 22 annotations for 20 links, and MDN has 19 for 26. The check needs to compare sets of external URLs, and this is not fixed yet.

## Results

### 1. PDF generation path and the cost of `chrome.debugger`

Calling `Page.printToPDF` through `chrome.debugger` works from an extension. Text was fully extractable on synthetic fixtures (`tokenCoverage` 1.0), and every PDF passed qpdf.

It has two costs, both observed directly.

- **Infobar while attached**
  - A bar reading "'<extension name>' started debugging this browser [Cancel]" appears above the tab.
  - Evidence: `prototype/out/spike0-attached-screen.png`
- **Install-time permission warnings**
  - The `chrome://extensions` details page listed three lines. They were observed in the Japanese locale, and the lines below are the English Chrome equivalents:
    - "Access the page debugger backend"
    - "Read and change all your data on all websites"
    - "Manage your downloads"
  - The manifest declared only `debugger`, `activeTab`, `scripting`, and `downloads`, so the all-sites warning comes from `debugger` (inferred).
  - Evidence: `prototype/out/spike0-extensions-details.png`

The alternative is `window.print()`, which opens the print dialog and has the user choose "Save as PDF". It needs no `debugger` permission but adds dialog steps on every save. It cannot be automated in E2E, so it was not measured.

### 2. Isolating the element

| Approach | What it does | Result |
| --- | --- | --- |
| hide (print CSS) | Set siblings of every ancestor to `display:none` under `@media print` | The site's own print stylesheet takes effect. On Wikipedia, link URLs were appended to the text and "(33 years ago)" and "View template" disappeared. MDN shrank by 845 CSS px in height |
| hide-screen | Same isolation under `@media screen`, then print after forcing screen media with `Emulation.setEmulatedMedia` | Best on real sites, with GitHub at 0.0016, Wikipedia at 0.0118, and text at 0.975 to 1.0 |
| clone | Replace the document with a copy that has computed styles inlined | Broke on GitHub (0.0923) and Wikipedia (0.0657). Closed shadow DOM appeared only because the page's custom element upgraded the copy again, not because of the inlining |

hide-screen is recommended. clone won only on the responsive fixture, and section 3 solves that case.

### 3. Relayout at print time

- **Cause**
  - With paper width set to the element width, media queries are evaluated against the paper width.
  - The responsive fixture switched from a row to a column layout: difference 0.97, three pages.
  - Fixing the element width in px did not help (`hide-fixw`).
- **Fix**
  - Printing on paper as wide as the viewport brought the difference to 0.0002.
  - The MediaBox and CropBox were then cropped to the element with pdf-lib. The result stays vector and passes qpdf.
  - Evidence: `prototype/spike-crop.mjs`
- **Condition**
  - The crop rectangle must come from the element's actual position in the print layout.
  - Wikipedia's infobox is `float: right`, so on viewport-wide paper it sits at the right edge. Cropping at the left edge left zero characters of text.

### 4. canvas, video, and cross-origin iframes

`printToPDF` prints all three as they are, so nothing needs to be inserted as a raster image.

- **canvas.** The difference is 0.0033, and the content matches.
- **video.** `printToPDF` prints the current frame. The difference is large (0.36), but it comes from color conversion and the content matches. Comparison image: `prototype/out/lab/cmp-video__hide-fixw.png`. Video regions are excluded from the visual check.
- **cross-origin iframe.** `printToPDF` prints the content, and its text `IFRAME CONTENT` is extractable.

### 5. Picker

| Approach | Result |
| --- | --- |
| CDP `Overlay.setInspectMode` | Works, but always selects the innermost element. In the test it picked `strong` instead of the card. The debugger must stay attached for the whole selection, so the infobar stays visible. Evidence: `prototype/out/spike-picker-hover.png` |
| Custom content script | Free to design moving to parent or child and cancelling. The debugger is attached only for the moment the PDF is generated |

A custom content script picker is recommended.

## Open issues

- **Residual difference on MDN**
  - Every approach leaves about 0.05. Headings and line spacing are slightly smaller in the PDF.
  - No child overflows horizontally, so print shrink-to-fit seems unlikely as the cause. The cause is not identified.
  - This fixture was excluded from the data used to set the thresholds.
- **Height when a block sits inside an inline custom element**
  - Printing with the height measured in the print layout still pushed content onto page 2.
  - Adding 300px of slack made it fit on one page.
  - The implementation therefore needs to check the PDF page count after printing and adjust.
- **Long elements**
  - PDF page dimensions have implementation limits. The commonly cited value is 200 inches (19200 CSS px), but that is an Acrobat limit and Chrome's limit was not checked (guess). Elements beyond the limit need splitting.
- **Environment variation**
  - Variation across machines and font environments was not measured.

## Additional spike: wasm-html-to-image 1.4.2

`wasm-html-to-image` is a renderer that bundles litehtml (HTML/CSS layout) and Skia (drawing) into wasm and can output PDF. Its README says "selectable vector PDFs". The spike checked whether it could replace the `debugger` path.

Procedure (script `prototype/lab-wasm.mjs`, output in `prototype/out/wasm/`):

1. Hide everything except the target in Chrome.
2. Inline the stylesheets as text and replace canvas and video with images.
3. Pass the whole document's HTML to `render({ format: "pdf", mediaType: "screen", width: <viewport width>, height: <element height> })`.
4. Crop the output to the element width and judge it with the same oracle as the Chrome path.

| Fixture | Text | Visual (banded) | Pages | Visual on the Chrome path |
| --- | --- | --- | --- | --- |
| grid-flex | 0.833 ("flex" extracted as "ex") | 0.0125 | 1 | 0.0013 |
| tall | 1.0 | 0.0909 | 1 | 0.0036 |
| dark | 1.0 | 0.0386 | 1 | 0.0010 |
| responsive | 1.0 | 0.0150 | 1 | 0.0002 (with cropping) |
| canvas | 1.0 | 0.0933 | 2 | 0.0033 |
| video | 1.0 | 0.1788 | 2 | 0.3591 (color conversion) |
| fixed-sticky | 0.677 | 0.0333 | 2 | 0.0006 |
| iframe-cross | iframe content missing | 0.0328 | 1 | 0.0168 |
| shadow | both open and closed missing | 0.0714 | 1 | 0.0009 (with height adjustment) |
| lazy-img | 1.0 | 0.0140 | 1 | 0.0005 |

Observations (measured):

- **Fonts differ from the screen**
  - The embedded font was Noto Sans JP (Type 3), not the Hiragino shown on screen.
  - The renderer cannot use OS fonts, so it cannot match what the user sees.
- **Ligatures break**
  - The "fl" ligature was not extractable, so "flex" came out as "ex".
  - Selecting or copying the text loses the same characters.
- **Links are dropped**
  - For the six links in grid-flex, the PDF had no `/URI` annotations.
- **Content is missing**
  - Neither open nor closed shadow DOM was rendered.
  - Cross-origin iframe content was not rendered either.
- **Units and pagination**
  - One CSS px is treated as one pt, so the physical size is 4/3 of Chrome's PDF.
  - Without `height`, the output is paginated every 1123 units.
  - Even with the element height, canvas, video, and fixed-sticky produced two pages.
- **Real sites could not be measured**
  - All three MHTML fixtures produced no result within two minutes.
  - The stall is either in serializing the HTML in the browser or in rendering in wasm, and it was not narrowed down.

Integration concerns for an extension (inferred, not verified):

- **Package size.** About 15MB of wasm (`html-to-image.wasm` 14.0MB and `quickjs.wasm` 1.1MB) would ship inside the extension.
- **CSP.** MV3 requires adding `wasm-unsafe-eval` to the extension pages CSP.
- **Fetching resources.** Fetching images and fonts from the extension likely requires `host_permissions`, in which case the all-sites warning remains even without `debugger`.

e2p does not use it as the main path. It was worse than Chrome's `printToPDF` on visuals, text, and links. If `debugger` were rejected, the alternative to compare against would still be `window.print()`.
