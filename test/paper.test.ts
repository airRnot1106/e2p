import { describe, expect, it } from "vitest";

import { MAX_ELEMENT_HEIGHT_PX, paperFor } from "../lib/background/paper";

const CHROME_MAX_PAPER_HEIGHT_PT = 65_535;
const PT_PER_INCH = 72;

describe(paperFor, () => {
  it("prints an element of ordinary height at full size", () => {
    expect(paperFor(960, 4800)).toStrictEqual({
      scale: 1,
      widthInches: 10,
      heightInches: 50,
    });
  });

  it("shrinks the paper and the drawing by the same factor when the element is taller than Chrome prints", () => {
    const paper = paperFor(960, 160_000);

    expect(paper).toStrictEqual({
      scale: 0.5,
      widthInches: 5,
      heightInches: 833.3333333333334,
    });
  });

  it("keeps the paper under Chrome's height limit up to the tallest element it accepts", () => {
    const paper = paperFor(960, MAX_ELEMENT_HEIGHT_PX);

    expect(paper?.scale).toBe(0.1);
    expect((paper?.heightInches ?? Infinity) * PT_PER_INCH).toBeLessThan(
      CHROME_MAX_PAPER_HEIGHT_PT
    );
  });

  it("refuses an element taller than the smallest scale can fit", () => {
    expect(paperFor(960, MAX_ELEMENT_HEIGHT_PX + 1)).toBeUndefined();
  });
});
