# Cancel with Esc

While the picker is showing, the user presses Esc. The picker disappears, nothing is downloaded, and the page is exactly as it was before the button was pressed.

## Sub-features

- `cancel-esc` ends the session with a cancelled result on Esc.
- `cancel-no-download` adds no download.
- `cancel-restore` removes the overlay and leaves the DOM and scroll position as they were.

## How to get to it (user POV)

- Press the e2p toolbar button, hover anything, and press Esc.

## Driving it with drive.ts

Preconditions:

- Doctor reports `HEALTHY`. qpdf is not needed.

- **Hover and press Esc.** Hover the second card's heading and press Esc. Run `$V/drive.ts cancel --fixture grid-flex.html --hover 'text="カード 2"'`. `picking.png` shows the highlight on the heading, and the drive prints `PASS cancelled` with `{"kind":"cancelled"}`.
- **No download.** The same command prints `PASS no-download` with `0 downloads were added`.
- **Page restored.** The same command prints `PASS dom-restored`, `PASS scroll-restored`, and `PASS overlay-removed`. `after.png` matches `before.png`.
- **Proof.** Keep the evidence directory from the last line. `report.json` has `"downloadsAdded": 0` and the cancelled result.

## Gotchas

- The download count is read from `chrome.downloads` in the shared profile, so the check compares counts before and after this journey only. Saves from earlier journeys in the same instance do not affect it.
- Esc reaches the picker only while the page has focus. The drive brings the tab to the front first. Do not press keys in another tab of the instance during a drive.
