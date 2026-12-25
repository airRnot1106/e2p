import { describe, expect, it } from "vitest";

import { paperFor } from "../lib/background/paper";

const CHROME_MAX_PAPER_HEIGHT_PX = 87_380;
const CSS_PX_PER_INCH = 96;

describe(paperFor, () => {
  it("prints an element of ordinary height at full size", () => {
    expect(paperFor(960, 4800)).toStrictEqual({
      scale: 1,
      widthInches: 10,
      heightInches: 50,
    });
  });

  it("shrinks the paper and the drawing by the same factor when the element is taller than Chrome prints", () => {
    expect(paperFor(960, 160_000)).toStrictEqual({
      scale: 0.5,
      widthInches: 5,
      heightInches: 833.3333333333334,
    });
  });

  it.each([
    [1280, 87_000],
    [1281, 135_090],
    [1447, 333_333],
    [777, 555_555],
  ])(
    "gives a %i px wide window paper that Chrome does not round, for a %i px element",
    (widthPx, heightPx) => {
      const paper = paperFor(widthPx, heightPx);
      const paperWidthPx = (paper?.widthInches ?? Number.NaN) * CSS_PX_PER_INCH;

      expect(paperWidthPx % 8).toBe(0);
      expect(paperWidthPx / (paper?.scale ?? Number.NaN)).toBeCloseTo(
        widthPx,
        9
      );
      expect((paper?.heightInches ?? Infinity) * CSS_PX_PER_INCH).toBeLessThan(
        CHROME_MAX_PAPER_HEIGHT_PX
      );
    }
  );

  it("prints the tallest element it accepts at the smallest scale Chrome allows", () => {
    expect(paperFor(960, 800_000)?.scale).toBe(0.1);
  });

  it("refuses an element that needs a smaller scale than Chrome allows", () => {
    expect(paperFor(960, 800_001)).toBeUndefined();
  });
});
