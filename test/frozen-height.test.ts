import { describe, expect, it } from "vitest";

import { frozenHeightPx } from "../lib/content/frozen-height";

const box = {
  borderBoxHeight: 900,
  paddingTop: 16,
  paddingBottom: 8,
  borderTop: 2,
  borderBottom: 4,
};

describe(frozenHeightPx, () => {
  it("keeps the border box height for a border-box element", () => {
    expect(frozenHeightPx({ ...box, boxSizing: "border-box" })).toBe(900);
  });

  it("subtracts the padding and the borders for a content-box element", () => {
    expect(frozenHeightPx({ ...box, boxSizing: "content-box" })).toBe(870);
  });

  it("does not go below zero when the padding and the borders exceed the box", () => {
    expect(
      frozenHeightPx({ ...box, borderBoxHeight: 10, boxSizing: "content-box" })
    ).toBe(0);
  });
});
