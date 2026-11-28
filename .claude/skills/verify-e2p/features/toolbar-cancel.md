# Cancel with the toolbar button

While the picker is showing, the user presses the e2p toolbar button again. The picker disappears exactly as it does on Esc: nothing is downloaded, and the page is as it was before the first press. A press while the extension prints or saves neither starts a second session nor interrupts the current one.

## Sub-features

- `toolbar-cancel` ends the picking session with a cancelled result when the button is pressed again.
- `toolbar-cancel-reply` returns `{"kind":"cancelled"}` from the second press too.
- `toolbar-cancel-no-download` adds no download.
- `toolbar-cancel-restore` removes the overlay and leaves the DOM and scroll position as they were.

## How to get to it (user POV)

- Press the e2p toolbar button, hover anything, and press the toolbar button again.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`. qpdf is not needed.

- **Hover and press the button again.** Hover the second card's heading, then call `e2pStartSession(tabId)` a second time, which is what the toolbar button calls. Run `$V/drive.ts toolbar-cancel --fixture grid-flex.html --hover 'text="カード 2"'`. `picking.png` shows the highlight on the heading, and the drive prints `PASS toggle-cancelled` and `PASS cancelled`, both with `{"kind":"cancelled"}`.
- **No download.** The same command prints `PASS no-download` with `0 downloads were added`.
- **Page restored.** The same command prints `PASS dom-restored`, `PASS scroll-restored`, and `PASS overlay-removed`. `after.png` matches `before.png`.
- **Proof.** Keep the evidence directory from the last line. `report.json` has `"downloadsAdded": 0`, the first session's `result`, and the second call's `toggleResult`.

## Gotchas

- The drive cannot press the second button during printing or saving, because the click that saves ends the picker first. The ignored press in those phases is covered by `test/session-phase.test.ts`, not by this journey.
- A press before the overlay appears is also ignored. The drive waits for the `e2p-picker` element before the second call, so the session is already picking.
