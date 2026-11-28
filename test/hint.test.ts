import { describe, expect, it } from "vitest";

import { hintCorner } from "../lib/content/hint";

const viewport = { width: 1280, height: 900 };
const hint = { width: 520, height: 30 };

describe(hintCorner, () => {
  it("sits at the bottom right when nothing is near it", () => {
    expect(
      hintCorner({
        pointer: { x: 200, y: 200 },
        highlight: { x: 100, y: 100, width: 300, height: 200 },
        viewport,
        hint,
      })
    ).toBe("bottom-right");
  });

  it("sits at the bottom right before the pointer moves", () => {
    expect(
      hintCorner({ pointer: undefined, highlight: undefined, viewport, hint })
    ).toBe("bottom-right");
  });

  it("moves to the top left when the pointer comes near the bottom right", () => {
    expect(
      hintCorner({
        pointer: { x: 1100, y: 840 },
        highlight: undefined,
        viewport,
        hint,
      })
    ).toBe("top-left");
  });

  it("moves to the top left when the highlight overlaps the bottom right", () => {
    expect(
      hintCorner({
        pointer: { x: 600, y: 500 },
        highlight: { x: 500, y: 400, width: 700, height: 460 },
        viewport,
        hint,
      })
    ).toBe("top-left");
  });

  it("stays at the bottom right when the highlight covers both corners and the pointer is near neither", () => {
    expect(
      hintCorner({
        pointer: { x: 640, y: 450 },
        highlight: { x: 0, y: 0, width: 1280, height: 900 },
        viewport,
        hint,
      })
    ).toBe("bottom-right");
  });

  it("follows the pointer when the highlight covers both corners", () => {
    expect(
      hintCorner({
        pointer: { x: 1200, y: 880 },
        highlight: { x: 0, y: 0, width: 1280, height: 900 },
        viewport,
        hint,
      })
    ).toBe("top-left");
  });

  it("keeps away from the pointer before the highlight", () => {
    expect(
      hintCorner({
        pointer: { x: 1100, y: 840 },
        highlight: { x: 0, y: 0, width: 400, height: 100 },
        viewport,
        hint,
      })
    ).toBe("top-left");
  });

  it("moves on a phone-sized viewport when the pointer nears the bottom right", () => {
    expect(
      hintCorner({
        pointer: { x: 300, y: 560 },
        highlight: undefined,
        viewport: { width: 375, height: 600 },
        hint: { width: 351, height: 48 },
      })
    ).toBe("top-left");
  });
});
