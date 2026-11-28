---
name: verify-e2p
description: Drives the e2p Chrome extension (MV3, saves a picked element as a vector PDF) the way a user does, in a real Chromium with the unpacked E2E build, and judges each saved PDF against the oracle policy. Use to prove a change to the picker, isolation, printing, cropping, padding, or saving works in the real extension, since `pnpm test` runs only pure unit tests.
---

# Verify e2p

e2p's only user surface is the extension inside Chrome: the toolbar button starts a picker on the page, the user hovers, moves with the arrow keys, clicks to save or presses Esc to cancel, and Chrome downloads a one-page PDF of the element with 16 CSS px of padding at the top and 8 CSS px on the other sides (D5 in `docs/plan.md`). `pnpm test` covers none of this. This skill launches a real instance, drives it with the mouse and keys through Playwright, and keeps the PDFs, screenshots, and per-clause verdicts as evidence.

Run every command from the repository root. `$V` below stands for `.claude/skills/verify-e2p/scripts`.

## Launch

```sh
V=.claude/skills/verify-e2p/scripts
$V/launch.ts            # add --headed to watch, --skip-build to reuse .output/chrome-mv3-e2e
```

It does four things, then exits and leaves the instance running.

1. Runs `pnpm build:e2e`, which writes `.output/chrome-mv3-e2e/`. That build is the production code plus `host_permissions` for localhost and 127.0.0.1, which stand in for `activeTab` because Playwright cannot press the toolbar button.
2. Starts the fixture server (`$V/serve.ts`) on `http://localhost:8001` and `http://127.0.0.1:8002`. It serves `.claude/skills/verify-e2p/fixtures/` on both, so `iframe-cross.html` can load a cross-origin frame.
3. Starts the Chromium that playwright-core bundles, headless by default, with a fresh profile in the OS temp directory, the unpacked E2E build, a 1280×900 window, device scale factor 2, and a DevTools port.
4. Connects over CDP, finds the extension's service worker, and checks that its manifest is the E2E build's and that `globalThis.e2pStartSession` exists.

Ready means the last line starts with `READY`, for example `READY cdp=http://127.0.0.1:55788 worker=chrome-extension://aohlgghmincjpnbfagemcmemcpeoeijd/background.js fixtures=http://localhost:8001/ state=…/test-results/verify-e2p/instance.json`. The pids, ports, profile path, and the hash of the loaded `background.js` go to `test-results/verify-e2p/instance.json`. Launch refuses to start while an instance recorded there is still alive.

First run on a machine: launch checks for Chromium before it builds or starts anything. If it says Chromium is not installed, run `pnpm exec playwright-core install chromium` and launch again. When a later step fails, launch stops the processes it already started and deletes the profile and `instance.json` before it exits, so the next launch can start at once.

Isolation: the fixture ports 8001 and 8002 are fixed, so only one instance can run per machine. Never drive an instance this run did not launch; run doctor first if `instance.json` already exists.

## Doctor

```sh
$V/doctor.ts
nix shell nixpkgs#qpdf -c $V/doctor.ts   # when qpdf is not on PATH
```

Read-only. It prints one `OK` or `FAIL` line per check and ends with `HEALTHY` (exit 0) or `UNHEALTHY` (exit 1): both recorded processes are alive, both origins serve fixtures, the CDP endpoint answers, `.output/chrome-mv3-e2e/background.js` is still the file that was loaded at launch, and the extension's worker reports the E2E `host_permissions` and the `e2pStartSession` hook. It also reports whether poppler (`pdftotext`, `pdftoppm`, `pdfinfo`) and `qpdf` are on PATH. A missing qpdf does not make the instance unhealthy, but judging needs it.

When `build-current` fails, the instance runs old code: run cleanup, then launch again.

## Drive

`drive.ts` connects to the instance, opens the fixture in a new tab, and runs one journey the way a user does.

```sh
nix shell nixpkgs#qpdf -c $V/drive.ts save --fixture grid-flex.html --hover 'text="カード 1"' --up 1 --target 'section > div:nth-child(1)'
$V/drive.ts cancel --fixture grid-flex.html --hover 'text="カード 2"'
```

Steps, in order:

1. Opens `http://localhost:8001/<fixture>` in a new tab and closes older tabs on the same URL. With `--scroll-to <selector>`, scrolls that element into view first.
2. Records the DOM (`documentElement.outerHTML`), the window scroll, the scroll of every scrolled element, and the download count, then takes `before.png`.
3. Starts a session by calling `globalThis.e2pStartSession(tabId)` in the service worker, which is the same function the toolbar button calls, and waits for the `e2p-picker` overlay element.
4. Moves the mouse onto `--hover <selector>` (at `--position x,y` inside it when given), presses ArrowUp `--up` times and ArrowDown `--down` times, and takes `picking.png` with the highlight showing.
5. `save` clicks the same point. `cancel` presses Escape. `toolbar-cancel` calls `e2pStartSession(tabId)` a second time, as a second press of the toolbar button does.
6. Waits for the session result, records the DOM and scroll again, takes `after.png`, and for `save` waits until `chrome.downloads` reports the file complete and copies it to `element.pdf`.
7. With `--target <css>` naming the element the journey should have saved, judges `element.pdf` against the policy (see Evidence). `--no-padding` judges as if the page had no padding, which must fail on the extension's PDFs.

Selectors are Playwright selectors: `text="…"` matches exact visible text, anything else is CSS. Prefer text and the fixtures' own structure over coordinates. Use `--position` only for an element whose centre lands on a child, as in `full-bleed.html`.

`judge.ts` judges a PDF that already exists, against fresh screen evidence from the instance:

```sh
nix shell nixpkgs#qpdf -c $V/judge.ts --pdf <dir>/element.pdf --fixture grid-flex.html --target 'section > div:nth-child(1)'
```

The feature recipes are in [features/README.md](features/README.md). Read the index before driving, and use the matching feature file.

## Evidence

Each drive writes one directory, `test-results/verify-e2p/evidence/<UTC timestamp>-<journey>-<fixture>/`, and prints its path on the last line.

| File | What it shows |
| --- | --- |
| `before.png`, `picking.png`, `after.png` | the tab before the session, with the picker highlight, and after the session |
| `dom-before.html`, `dom-after.html` | the page DOM on both sides of the session |
| `element.pdf` | the PDF the extension downloaded (`save` only) |
| `screen-target.png`, `pdf-raster.png` | the target as the screen shows it, and the PDF page rasterized at the same scale (with `--target`) |
| `verdict.txt`, `verdict.json` | one `PASS` or `FAIL` line per policy clause with its measured value and limit, and the padding the judge expected |
| `report.json` | the journey, viewport, session result, scroll positions, download record, and every check |

The drive prints one line per check and exits 0 only when all pass. The checks are `dom-restored`, `scroll-restored`, `hint-shown`, `overlay-removed`, then `saved`, `pdf-downloaded`, `hint-absent`, and `policy` for `save`, `cancelled` and `no-download` for `cancel` and `toolbar-cancel`, plus `toggle-cancelled` for `toolbar-cancel`.

The policy is `test/oracle/policy.ts`, the same module the unit tests cover. Its clauses are `well-formed` (qpdf), `text-selectable`, `links-preserved`, `single-page-fit`, `words-in-place`, and `graphics-match`. The screen side is taken live from the unmodified fixture in a separate tab, never from the extension's code. The judge expects the D5 padding: 16 px at the top, 8 px at the bottom, and 8 px on the left and right while the 1280 px viewport has room, shrinking to 0 for a target as wide as the viewport.

Proof standards:

- Drive the real user path: the picker with the mouse and keys. The only shortcut is starting the session through `e2pStartSession`, because Playwright cannot press the toolbar button.
- Capture the action and the result: `picking.png` shows what was highlighted, and `after.png` and the DOM files show the page afterwards.
- Verify the side effect: a `saved` result is not proof until `element.pdf` exists and the verdict holds.
- A journey that fails stays failed. Do not loosen a selector, the policy, or its calibration to make it pass. Write the reason in the feature's `Gotchas`.

## Cleanup

```sh
$V/cleanup.ts
```

It stops the Chromium and the fixture server whose pids `instance.json` recorded, each with its process group (SIGTERM, then SIGKILL after 5 s), deletes the temporary profile and `instance.json`, and prints `evidence kept in …/test-results/verify-e2p/evidence`. It never kills by process name and never touches the evidence directory. `test-results/` is gitignored. Run cleanup after every failed attempt too.

## Helpers

All helpers are executable TypeScript that Node 24 runs directly. They import the policy from `test/oracle/` and Playwright from the `playwright-core` dev dependency.

| Command | Purpose |
| --- | --- |
| `$V/launch.ts [--headed] [--skip-build]` | build, start the fixture server and Chromium, write `instance.json` |
| `$V/doctor.ts` | read-only health check of the running instance and the PDF tools |
| `$V/drive.ts save\|cancel\|toolbar-cancel --fixture <file> --hover <selector> [--up n] [--down n] [--scroll-to <selector>] [--position x,y] [--target <css>] [--no-padding]` | run one journey and write its evidence |
| `$V/judge.ts --pdf <file> --fixture <file> --target <css> [--viewport-width px] [--no-padding]` | judge an existing PDF, writing the verdict next to it |
| `$V/cleanup.ts` | stop what launch started and keep the evidence |
| `$V/serve.ts` | the fixture server that launch starts in the background; not run by hand |

`scripts/lib/` holds the shared code: `instance.ts` (state file, CDP connection, waking the service worker), `fixture-server.ts`, `page.ts` and `screen-evidence.ts` (screen side), `pdf-evidence.ts` and `tools.ts` (poppler and qpdf), and `judge.ts`.
