# e2p implementation plan

e2p is a Chrome extension (MV3) that saves an element the user picks as a vector PDF with selectable text. Building on the conclusions in `docs/spike-report.md`, this plan splits the implementation into a sequence of small, verifiable PRs.

## What changes

- Add an MV3 extension, the oracle, fixtures, and E2E tests to the empty repository.
- Generate PDFs with the approach the spike recommends:
  1. Hide everything except the target under `@media screen`.
  2. Force screen media through `chrome.debugger`.
  3. Print with `Page.printToPDF` on paper as wide as the viewport.
  4. Crop the MediaBox and CropBox to the element.
- Build the picker as a custom content script.

## Decisions (made 2026-11-28)

- **D1**: Accept the `chrome.debugger` infobar and the install-time all-sites permission warning.
- **D2**: Paper size always fits the element (fit). No PR7.
- **D3**: Start only from the toolbar button. Only one element can be selected. No `contextMenus` or `commands`.
- **D4**: Personal use. Chrome Web Store review is out of scope.

Because of D3, E2E tests cannot reproduce the start action: Playwright cannot press the toolbar button. The E2E build alone therefore adds `host_permissions: ["http://localhost/*", "http://127.0.0.1/*"]`, and tests call the service worker's start handler directly. The production manifest does not get these permissions. A PR0 unit test checks that the two manifests differ only in this field.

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
|---|---|---|---|
| PR0 | — | `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `wxt.config.ts`, `manifest.ts`, `entrypoints/background.ts`, `vitest.config.ts`, `playwright.config.ts`, `test/*` | No |
| PR1 | PR0 | `test/oracle/*`, `test/fixtures/*`, `test/fixture-server.ts`, `scripts/snapshot-real-sites.ts` | No |
| PR2 | PR1 | `lib/types.ts`, `lib/content/isolate.ts`, `test/e2e/isolate.spec.ts` | No |
| PR3 | PR2 | `lib/background/printer.ts`, `lib/background/crop.ts`, `test/e2e/capture.spec.ts` | No |
| PR4 | PR1 | `lib/content/picker.ts`, `lib/content/selector.ts`, `test/e2e/picker.spec.ts` | Yes |
| PR5 | PR3, PR4 | `lib/background/session.ts`, `entrypoints/background.ts`, `manifest.ts`, `test/e2e/flow.spec.ts` | Yes |
| PR6 | PR5 | `lib/background/session.ts`, `lib/background/printer.ts`, `test/e2e/errors.spec.ts`, `test/fixtures/*` | Yes |

## Design

### Two structures compared

- **A: isolate in the page, print in the service worker**
  - The content script owns marking and restoring the DOM.
  - The service worker owns the debugger session and PDF processing.
- **B: the service worker does everything over CDP**
  - It injects the isolation script with `Runtime.evaluate`; the content script only hosts the picker.

A is chosen, for three reasons.

- **Each piece of state has one owner**: the content script that changed the DOM restores it, and only the service worker attaches and detaches the debugger.
- **The infobar is visible for less time**: B keeps the debugger attached through isolation and measurement.
- **Testable on its own**: isolation can be tested without the debugger.

### Types

```ts
// lib/types.ts
type TabId = number & { readonly __brand: "TabId" };
type CssSelector = string & { readonly __brand: "CssSelector" };
type CssRect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

type Target = { readonly tabId: TabId; readonly selector: CssSelector };

// Measured on the isolated page. Printing uses screen media on viewport-wide paper, so this matches the print layout
type IsolatedLayout = { readonly pageWidthPx: number; readonly pageHeightPx: number; readonly crop: CssRect };

type CaptureError =
  | { readonly kind: "restricted-page"; readonly url: string }      // chrome://, the Web Store, etc.
  | { readonly kind: "target-gone"; readonly selector: CssSelector }
  | { readonly kind: "debugger-detached"; readonly reason: string }  // e.g. the user pressed Cancel on the infobar
  | { readonly kind: "page-count-mismatch"; readonly pages: number };

type CaptureResult = { readonly kind: "ok"; readonly pdf: Uint8Array } | { readonly kind: "error"; readonly error: CaptureError };

// Messages between the content script and the service worker, validated by the receiver as a boundary
type Message =
  | { readonly type: "isolate"; readonly selector: CssSelector }
  | { readonly type: "isolated"; readonly layout: IsolatedLayout }
  | { readonly type: "restore" }
  | { readonly type: "picked"; readonly selector: CssSelector }
  | { readonly type: "pick-cancelled" };
```

### Execution contexts

| Context | Owns |
|---|---|
| content script | `picker.ts` (selection UI; overlay in a closed shadow root), `selector.ts` (unique selector generation), `isolate.ts` (marking, `<style>` injection, measurement, restore; idempotent) |
| service worker | `printer.ts` (`withDebugger(tabId, fn)` always detaches; `setEmulatedMedia` → `printToPDF` → check the PDF page count and reprint with more height if it does not match), `crop.ts` (sets MediaBox and CropBox with pdf-lib), `session.ts` (state machine: idle → picking → capturing → saving → idle; every failure path goes through restore and detach) |
| offscreen document | Not used. pdf-lib runs inside the service worker, and the PDF is saved by passing a data URL to `chrome.downloads` |

### Minimal permissions

| Permission | Purpose |
|---|---|
| `activeTab` | Temporary access to the tab where the user started the extension |
| `scripting` | Injecting the content script |
| `debugger` | `printToPDF` and `setEmulatedMedia` |
| `downloads` | Saving the PDF |

The production build has no `host_permissions`. Only the E2E build adds localhost (see Decisions).

## PR details

Each PR is verified with three boxes: unit, live (driving the real extension), and perf. Live checks load the unpacked extension with `launchPersistentContext` and use fixtures marked with `[data-e2p-target]`.

### PR0: scaffold

- [x] Depends on: —
- [x] Files touched: see the table above
- [x] Builds: pnpm, TypeScript, building with WXT, the MV3 manifest skeleton, vitest, and the Playwright E2E harness
- [ ] The content script is not listed in the manifest; WXT's `registration: "runtime"` injects it when the toolbar button is pressed (PR2 onward)
- [x] Visible result: `pnpm build` produces the extension in `.output/chrome-mv3/`, and `pnpm build:e2e` in `.output/chrome-mv3-e2e/`. E2E checks that its service worker starts
- [x] unit: `pnpm test` passes
- [x] live: `pnpm test:e2e` checks that the service worker URL starts with `chrome-extension://` and that the loaded manifest is the E2E build's
- [x] perf: not applicable (no runtime work yet)
- [x] Generate the production and E2E manifests and check in a unit test that they differ only in `host_permissions`

### PR1: oracle and fixtures

- [ ] Depends on: PR0
- [ ] Builds: port `prototype/oracle.mjs` to TypeScript, with two fixes:
  - Compare links as sets of external URLs
  - Exclude video regions from the visual check
- [ ] Builds: 11 synthetic fixtures and 3 real-site MHTML fixtures, plus a script that regenerates the MHTML
- [ ] Visible result: `pnpm oracle <pdf> <ref.png> <expected.json>` prints pass/fail and the number for each angle
- [ ] unit: judge the PDFs from `prototype/out/lab` as fixed inputs
  - Must pass: `grid-flex__hide-fixw`, `tall__hide-fixw`
  - Must fail: `responsive__hide-fixw` (visual), `fixed-sticky__hide-fixw` (text 0.235), `shadow__hide-fixw` (2 pages)
- [ ] live: serve fixtures from two origins and check that the cross-origin iframe renders
- [ ] perf: not applicable

### PR2: isolation and measurement (content script)

- [ ] Depends on: PR1
- [ ] Builds: `isolate(selector) → IsolatedLayout` and `restore()`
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
- [ ] Builds: `capture(target) → CaptureResult`
  - Order: `withDebugger` → `Emulation.setEmulatedMedia({ media: "screen" })` → `printToPDF` on viewport-wide paper → check the page count (reprint with more height, at most twice) → crop → detach
- [ ] Visible result: given one selector, returns a PDF of just that element
- [ ] unit: check that `crop.ts` sets MediaBox and CropBox and that the result passes qpdf
- [ ] live: call `capture` from the service worker and meet the oracle criteria on every fixture
  - Synthetic fixtures: text 1.0, visual 0.02 or less overall and 0.06 or less for the worst band, one page, qpdf OK
  - Real sites: text 0.95 or more; MDN's visual difference does not exceed its current value (0.05)
  - `shadow` fits on one page
  - Text is extractable from Wikipedia's infobox (`float: right`)
- [ ] perf: median time from calling `capture` to receiving the PDF on `tall` and the GitHub README (5 runs each). This PR sets the baseline; later PRs fail at more than 1.5×
- [ ] Record how long the infobar is visible, as the time from attach to detach

### PR4: picker (content script; changes interaction, review required)

- [ ] Depends on: PR1 (can run in parallel with PR2)
- [ ] Builds: highlight on hover; `↑` moves to the parent and `↓` to a child; click confirms and Esc cancels. The overlay lives in a closed shadow root so page CSS cannot affect it. `selector.ts` generates a unique selector
- [ ] Visible result: on `grid-flex`, hovering a card's heading, pressing `↑` once, and clicking selects the whole card
- [ ] unit: for every fixture, `querySelectorAll` with a selector from `selector.ts` returns exactly one element
- [ ] live: perform the steps above with Playwright; the selector in `picked` points to the whole card, and no overlay remains on the page after Esc. Attach screenshots of the interaction to the PR
- [ ] perf: move the mouse 100 times on `real-github-readme` and record the p95 time per highlight update. Fail above 16ms

### PR5: start and save (review required)

- [ ] Depends on: PR3, PR4
- [ ] Builds: the `session.ts` state machine, starting from the toolbar button (`chrome.action.onClicked`), and saving with `chrome.downloads`. The file name comes from the page title and the date and time
- [ ] Visible result: start → select → save in a single flow
- [ ] unit: test the state machine's transition table. A failure in any state returns to idle and calls restore and detach
- [ ] live: in the E2E build, call the same handler as `onClicked` from the service worker and go from selection to download. The saved PDF meets the oracle criteria. Run headed and record the screen while the infobar is visible
- [ ] Manual check: load the production build unpacked and save once from the toolbar button. Attach the recording to the PR
- [ ] perf: median time from start to download completion; it must not exceed PR3's value plus the time spent in the picker

### PR6: failure handling (review required)

- [ ] Depends on: PR5
- [ ] Builds: in the following four cases, show the user the reason and return to idle
  - `chrome://` and Web Store pages (`restricted-page`)
  - The element disappeared after selection (`target-gone`)
  - Cancel was pressed on the infobar (`debugger-detached`)
  - Elements too tall for one page: measure the page dimension limit and split elements that exceed it
- [ ] live: one fixture per case; an error is shown, and no marks or `<style>` remain on the page
- [ ] perf: not applicable

## Open issues

- **Residual difference on MDN**
  - A visual difference of about 0.05 remains, cause unknown.
  - PR3 checks only that it does not exceed the current value.
- **Environment variation**
  - The margin between the 0.02 threshold and the largest correct value (0.0168) is only 1.2×.
  - Measure variation in other environments such as CI before relying on the threshold there.
- **The production `activeTab` path**
  - E2E does not exercise it. Only PR5's manual check covers it.
