# e2p implementation plan

e2p is a Chrome extension (MV3) that saves an element the user picks as a vector PDF with selectable text. Building on the conclusions in `docs/spike-report.md`, this plan splits the implementation into a sequence of small, verifiable PRs.

## What changes

- Add an MV3 extension, the oracle's policy with its unit tests, and a project-local verification skill (`.claude/skills/verify-e2p/`) that drives the real extension, to the empty repository.
- Generate PDFs with the approach the spike recommends:
  1. Hide everything except the target under `@media screen`.
  2. Force screen media through `chrome.debugger`.
  3. Print with `Page.printToPDF` on paper as wide as the viewport.
  4. Crop the MediaBox and CropBox to the element.
- Build the picker as a custom content script.

## Decisions (made 2026-11-28)

- **D1.** Accept the `chrome.debugger` infobar and the install-time all-sites permission warning.
- **D2.** Paper size always fits the element (fit). No PR7.
- **D3.** Start only from the toolbar button. Only one element can be selected. No `contextMenus` or `commands`. Pressing the button again while the picker is showing cancels the pick, the same as Esc. A press while printing or saving is ignored.
- **D4.** Personal use. Chrome Web Store review is out of scope.
- **D5.** The PDF keeps padding around the element by default, 16 CSS px at the top and 8 CSS px on the other sides, because text, shadows, and outlines often paint outside the element's border box. The padding shows the page's background. The paper stays as wide as the viewport. Wherever the element sat on the page, isolation places its left edge 8 CSS px from the left edge of the paper, or closer when the element is less than 16 CSS px narrower than the viewport, so that its right edge stays on the paper. The left padding is therefore the smaller of 8 CSS px and the room the viewport leaves beside the element, and the right padding is the smaller of 8 CSS px and the room left after that. An element as wide as the viewport gets no horizontal padding.

Because of D3, live checks cannot reproduce the start action: Playwright cannot press the toolbar button. The E2E build alone therefore adds `host_permissions: ["http://localhost/*", "http://127.0.0.1/*"]`, and the verify-e2p skill calls the service worker's start handler (`globalThis.e2pStartSession`) directly. The production manifest does not get these permissions. A unit test on `createManifest` checks that the two manifests differ only in this field.

## PR order and dependencies

```
PR0 scaffold
 └─ PR1 oracle and fixtures
     ├─ PR2 isolation and measurement (content script)
     │   └─ PR3 printing and cropping (service worker)
     │       └─ PR5 start and save
     │           └─ PR6 failure handling
     └─ PR4 picker (can run in parallel with PR2)
```

| PR | Depends on | Files touched | Changes interaction (review required) |
| --- | --- | --- | --- |
| PR0 | none | `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `wxt.config.ts`, `manifest.ts`, `entrypoints/background.ts`, `vitest.config.ts`, `test/*` | No |
| PR1 | PR0 | `test/oracle/*`, `.claude/skills/verify-e2p/*` | No |
| PR2 | PR1 | `lib/types.ts`, `lib/content/isolate.ts`, verify-e2p feature | No |
| PR3 | PR2 | `lib/background/printer.ts`, `lib/background/crop.ts`, verify-e2p feature | No |
| PR4 | PR1 | `lib/content/picker.ts`, `lib/content/selector.ts`, verify-e2p feature | Yes |
| PR5 | PR3, PR4 | `lib/background/session.ts`, `entrypoints/background.ts`, `manifest.ts`, verify-e2p feature | Yes |
| PR6 | PR5 | `lib/background/session.ts`, `lib/background/printer.ts`, verify-e2p feature and fixtures | Yes |

## Design

### Two structures compared

- **A: isolate in the page, print in the service worker**
  - The content script owns marking and restoring the DOM.
  - The service worker owns the debugger session and PDF processing.
- **B: the service worker does everything over CDP**
  - It injects the isolation script with `Runtime.evaluate`, and the content script only hosts the picker.

A is chosen, for three reasons.

- **Each piece of state has one owner.** The content script that changed the DOM restores it, and only the service worker attaches and detaches the debugger.
- **The infobar is visible for less time.** B keeps the debugger attached through isolation and measurement.
- **Isolation is testable on its own.** Tests can run isolation without the debugger.

### Types

```ts
type TabId = number & { readonly __brand: "TabId" };
type CssSelector = string & { readonly __brand: "CssSelector" };
type CssRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type Target = { readonly tabId: TabId; readonly selector: CssSelector };

type IsolatedLayout = {
  readonly paperWidthPx: number;
  readonly paperHeightPx: number;
  readonly crop: CssRect;
};

type CaptureError =
  | { readonly kind: "restricted-page"; readonly url: string }
  | { readonly kind: "target-gone"; readonly selector: CssSelector }
  | {
      readonly kind: "debugger-detached";
      readonly reason: `${chrome.debugger.DetachReason}`;
    }
  | { readonly kind: "page-count-mismatch"; readonly pages: number };

type CaptureResult =
  | { readonly kind: "ok"; readonly pdf: Uint8Array }
  | { readonly kind: "error"; readonly error: CaptureError };

type ToContentScript =
  | { readonly type: "isolate"; readonly selector: CssSelector }
  | { readonly type: "restore" };

type ToServiceWorker =
  | { readonly type: "isolated"; readonly layout: IsolatedLayout }
  | { readonly type: "picked"; readonly selector: CssSelector }
  | { readonly type: "pick-cancelled" };
```

### Execution contexts

| Context | Owns |
| --- | --- |
| content script | `picker.ts` is the selection UI, with its overlay in a closed shadow root. The overlay holds the hint text from `hint.ts` (`PICKER_HINT`) in a pill that `hintCorner` moves between the bottom-right and top-left corners away from the pointer and the highlight, and it is removed before isolation. `selector.ts` generates a unique selector. `isolate.ts` marks the DOM, injects `<style>`, keeps every box in the element at its on-screen height so that `vh` resolved against the paper cannot stretch it, measures, and restores, and calling it twice gives the same result |
| service worker | `printer.ts` wraps each capture in `withDebugger(tabId, fn)`, which always detaches. It calls `setEmulatedMedia` and then `printToPDF`, checks the PDF page count, and reprints with more height if the count is wrong. `crop.ts` sets MediaBox and CropBox with pdf-lib. `session.ts` keeps one phase per tab (`session-phase.ts`: no entry for idle, then `starting`, `picking`, `cancelling`, `capturing`), and every failure path goes through restore and detach. A toolbar press in `picking` sends `cancel-pick` to the content script and moves to `cancelling`, and a press in any other phase of a running session is ignored |
| offscreen document | Not used. pdf-lib runs inside the service worker, and the PDF is saved by passing a data URL to `chrome.downloads` |

### Minimal permissions

| Permission | Purpose |
| --- | --- |
| `activeTab` | Temporary access to the tab where the user started the extension |
| `scripting` | Injecting the content script |
| `debugger` | `printToPDF` and `setEmulatedMedia` |
| `downloads` | Saving the PDF |

The production build has no `host_permissions`. Only the E2E build adds localhost (see Decisions).

## PR details

Each PR is verified with three boxes: unit, live (driving the real extension), and perf.

### Verification approach

- **Unit (`pnpm test`, CI).** Only pure unit tests that start no external process: no browser, no poppler or qpdf, and no `wxt build`. npm packages used in-process, such as pdf-lib, pngjs, and zod, are allowed. CI runs them in one ubuntu-latest job, next to the `check` job.
- **Live (the verify-e2p skill, by hand or by an agent).** `.claude/skills/verify-e2p/SKILL.md` builds the E2E variant, launches Chromium with the unpacked extension, serves the fixtures from `http://localhost:8001` and `http://127.0.0.1:8002`, starts a session through `e2pStartSession`, drives the picker with the mouse and keys, and judges the downloaded PDF with the policy in `test/oracle/policy.ts`. It needs poppler and qpdf on PATH. Its evidence goes to `test-results/verify-e2p/evidence/`, and cleanup keeps it. The feature map in `.claude/skills/verify-e2p/features/` lists the journeys each PR's live box refers to.
- Fixtures are in `.claude/skills/verify-e2p/fixtures/`, and the oracle fixtures mark their target with `[data-e2p-target]`.

### PR0: scaffold

- [x] Depends on: none
- [x] Files touched: see the table above
- [x] Builds: pnpm, TypeScript, building with WXT, the MV3 manifest skeleton, and vitest
- [ ] The content script is not listed in the manifest. WXT's `registration: "runtime"` injects it when the toolbar button is pressed (PR2 onward)
- [x] Visible result: `pnpm build` produces the extension in `.output/chrome-mv3/`, and `pnpm build:e2e` in `.output/chrome-mv3-e2e/`. The skill's launch and doctor check that its service worker starts
- [x] unit: `pnpm test` passes
- [x] live: verify-e2p's `launch.ts` and `doctor.ts` check that the extension's service worker is running and that the loaded manifest is the E2E build's
- [x] perf: not applicable (no runtime work yet)
- [x] Generate the production and E2E manifests and check in a unit test on `createManifest` that they differ only in `host_permissions`

### PR1: oracle and fixtures

- [x] Depends on: PR0
- [x] Builds: an oracle in `test/oracle/` that separates policy from details.
  - Policy (`policy.ts`) is a table of clauses, each an id and a statement with no numbers. `judgePolicy(evidence, calibration)` is a pure function that returns one verdict per clause.
    - `well-formed`: qpdf's structural check passes without warnings.
    - `text-selectable`: every character visible on screen inside the target can be extracted from the PDF, and so can every token the fixture marks with `data-e2p-must`.
    - `links-preserved`: the PDF links to exactly the external URLs of the links visible in the target on screen.
    - `single-page-fit`: the PDF has exactly one page, and the page is the size of the target on screen.
    - `words-in-place`: each word in the PDF sits where the same characters sit on screen.
    - `graphics-match`: with all text masked, the PDF looks like the screen. Backgrounds, images, and canvas are there, and nothing from outside the target is.
  - Evidence is what the measurement layer collects. On the screen side, `screen-evidence.ts` (now in the verify-e2p skill's `scripts/lib/`) collects one box per visible code point (NFKC, clipped to the target and its overflow ancestors, including open and closed shadow roots and cross-origin iframes), the visible external links, the target's size, and a screenshot of the target. On the PDF side, `pdf-evidence.ts` (also in the skill) reads words with boxes from `pdftotext -bbox -raw -cropbox`, link URIs, the page count and size, a raster at the device scale, and the qpdf status. The PDF decides how characters group into words, and each word claims the matching run in the screen's character stream.
  - Calibration (`calibration.ts`) holds the numbers, chosen by OS family (darwin, linux). A fixture can override a limit in its `e2p-fuzzy` meta. Each limit records its measured basis as data: the largest value good PDFs reached, the noise floor, and the nearest mutant it exists to catch.
- [x] Builds: 13 synthetic fixtures, now in `.claude/skills/verify-e2p/fixtures/`. Ten are ported from the spike. Three reproduce what the spike found on real sites, so no site snapshots are committed. `print-css` has a print stylesheet that appends link URLs and hides an element. `float-right` has a floated infobox. `fixed-header` has a fixed header over a tall target. Only `canvas` overrides a limit, because text drawn into the canvas is pixels that the text mask does not cover.
- [x] Builds: no committed reference images. The screen evidence is taken live, in the same run and on the same machine as the PDFs, from the unmodified page with only fixed and sticky elements outside the target hidden. It is never taken from the code that produces PDFs.
- [x] Builds: the policy takes the padding the page is expected to carry (`extensionPagePadding`, D5), so `single-page-fit`, `words-in-place`, and `graphics-match` judge the extension's padded page against the target on screen.
- [x] unit: each clause has a passing case and at least one failing case on hand-built evidence, and so do the padding rule, the word matching, the mask, the banded comparison, and the calibration placement rule.
- [x] live: verify-e2p judges the extension's PDFs with this policy, and the fixture server serves two origins so that `iframe-cross` renders its frame from the second one.
- [x] CI runs `pnpm test` on ubuntu-latest.
- [x] perf: not applicable
- Removed on 2026-11-28 to keep `pnpm test` free of external processes: the Playwright reference capturer, the mutation table and PDF transforms, the parallel judge pool, the verdict pins, the metamorphic checks, `pnpm oracle`, and `pnpm smoke:real`. The calibration values they measured stay in `calibration.ts` with their recorded basis.

Each limit is four times the largest value good PDFs reached, after raising that value to a noise floor of a quarter CSS pixel for geometry and 0.001 for masked pixel shares. The mutant a limit exists to catch must reach at least four times the limit, and a unit test enforces both. The vertical position of a word is compared against the band of offsets, as a share of the character height, that good PDFs show on that OS, because the font bounding boxes pdftotext reports differ between macOS and Linux.

Scroll containers are captured as seen on screen. In `fixed-sticky`, only the rows visible at `scrollTop` 0 count as visible characters.

### PR2: isolation and measurement (content script)

- [ ] Depends on: PR1
- [ ] Builds: `isolate(selector)`, which returns an `IsolatedLayout`, and `restore()`
  - Set siblings of every ancestor to `display:none`
  - Neutralize ancestors' margin, padding, border, position, and transform
  - Align the target's border box to the origin (pull it up by the amount of child margin that collapses outside it)
  - Measure float and positioned offsets and reflect them in the crop
- [ ] Visible result: a screenshot after isolation matches a screenshot of the original element
- [ ] unit: with vitest and happy-dom, check that `restore()` returns the DOM to its original state and that calling `isolate` twice gives the same result
- [ ] live: for every fixture, compare the element screenshot after isolation with the one before using the banded check, at 0.02 or less. After `restore()`, `document.documentElement.outerHTML` matches its value before isolation
- [ ] perf: record the time `isolate` takes on `tall` (baseline). Investigate if it exceeds 100ms

### PR3: printing and cropping (service worker)

- [ ] Depends on: PR2
- [ ] Builds: `capture(target)`, which returns a `CaptureResult`
  - Order: attach with `withDebugger`, call `Emulation.setEmulatedMedia({ media: "screen" })`, call `printToPDF` on viewport-wide paper, check the page count and reprint with more height at most twice, crop, and detach
- [ ] Visible result: given one selector, returns a PDF of just that element
- [x] unit: check that `crop.ts` sets MediaBox and CropBox (`test/crop.test.ts`). That the result passes qpdf is checked live by verify-e2p's `well-formed` clause
- [ ] live: call `capture` from the service worker and meet the oracle criteria on every fixture
  - Synthetic fixtures: every policy clause holds under the calibration for the OS family and the fixture's override
  - Real sites (manual, see Open issues): every visible character is selectable text, as on synthetic fixtures. Only the graphics limits are relaxed, and MDN's visual difference does not exceed its current value (0.05)
  - `shadow` fits on one page
  - Text is extractable from Wikipedia's infobox (`float: right`)
- [ ] perf: median time from calling `capture` to receiving the PDF on `tall` and the GitHub README (5 runs each). This PR sets the baseline, and later PRs fail at more than 1.5 times it
- [ ] Record how long the infobar is visible, as the time from attach to detach

### PR4: picker (content script, changes interaction, review required)

- [ ] Depends on: PR1 (can run in parallel with PR2)
- [ ] Builds: the picker highlights the hovered element. The up arrow key moves to the parent and the down arrow key to a child. A click confirms, and Esc or a second press of the toolbar button cancels. The overlay lives in a closed shadow root so page CSS cannot affect it, and shows a hint pill with these keys in a corner away from the pointer and the highlight. `selector.ts` generates a unique selector
- [ ] Visible result: on `grid-flex`, hovering a card's heading, pressing the up arrow key once, and clicking selects the whole card
- [ ] unit: for every fixture, `querySelectorAll` with a selector from `selector.ts` returns exactly one element
- [ ] live: perform the steps above with Playwright. The selector in `picked` points to the whole card, and no overlay remains on the page after Esc. Attach screenshots of the interaction to the PR
- [ ] perf: move the mouse 100 times on the live GitHub README and record the p95 time per highlight update. Fail above 16ms

### PR5: start and save (review required)

- [ ] Depends on: PR3, PR4
- [ ] Builds: the `session.ts` state machine, starting from the toolbar button (`chrome.action.onClicked`), and saving with `chrome.downloads`. The file name comes from the page title and the date and time
- [ ] Visible result: one flow starts the picker, selects an element, and saves the PDF
- [ ] unit: test the state machine's transition table. A failure in any state returns to idle and calls restore and detach
- [ ] live: in the E2E build, call the same handler as `onClicked` from the service worker and go from selection to download. The saved PDF meets the oracle criteria. Run headed and record the screen while the infobar is visible
- [ ] Manual check: load the production build unpacked and save once from the toolbar button. Attach the recording to the PR
- [ ] perf: median time from start to download completion. It must not exceed PR3's value plus the time spent in the picker

### PR6: failure handling (review required)

- [ ] Depends on: PR5
- [ ] Builds: in the following four cases, show the user the reason and return to idle
  - `chrome://` and Web Store pages (`restricted-page`)
  - The element disappeared after selection (`target-gone`)
  - Cancel was pressed on the infobar (`debugger-detached`)
  - Elements too tall for one page: Chrome prints paper up to 65535 pt (87380 CSS px). A taller element is printed at a smaller scale and enlarged afterwards, and an element that needs a scale below 0.1, at about 800000 CSS px, ends with `too-tall`
- [ ] live: one fixture per case. The extension shows an error, and no marks or `<style>` remain on the page
- [ ] perf: not applicable

## Open issues

- **Residual difference on MDN**
  - A visual difference remains, and its cause is unknown. The spike measured about 0.05 on one article. On 2026-11-28, the former `pnpm smoke:real` script measured 0.0432 overall and 0.618 in the worst band on the `aspect-ratio` article, before text was masked.
  - MDN also generates playground and issue-report URLs per page load, so `links-preserved` differs between any two loads of the same article and is informational on real sites.
  - PR3 checks only that the masked graphics difference does not exceed the current value.
- **The Linux calibration is no longer exercised**
  - The Linux limits come from the phase-1 ubuntu-latest run and were confirmed by CI run 46134426249 on commit 9abd9c1. CI no longer runs any browser, so nothing checks them on Linux now. verify-e2p runs on the machine it is invoked on.
- **What the measurement cannot see**
  - Words are compared by their edges, so a glyph misplaced inside a word goes unnoticed.
  - The pixel comparison does not count a change between very light colors and white, such as losing a `#def` background. `no-backgrounds` therefore applies only to fixtures with darker backgrounds.
  - Text inside an SVG image is drawn as PDF text but is not on-screen text, so the text mask does not cover it. `narrow-letters` therefore skips `lazy-img`.
  - Links inside shadow roots and iframes are not collected on the screen side.
- **Real sites are covered only manually**
  - No real-site snapshots are committed, so nothing automatic catches a regression that only real sites trigger. The E2E build has host permissions only for localhost, so verify-e2p cannot drive the extension on a real site. A real-site check needs the production build loaded by hand.
- **Live checks are not in CI**
  - Every check that needs Chromium, poppler, or qpdf lives in the verify-e2p skill and runs only when someone invokes it. A change that breaks the picker, isolation, or printing passes CI until a skill run catches it.
- **The production `activeTab` path**
  - E2E does not exercise it. Only PR5's manual check covers it.
