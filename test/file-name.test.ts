import { describe, expect, it } from "vitest";

import { fileNameFor } from "../lib/background/file-name";

const savedAt = new Date(2026, 10, 28, 9, 5, 7);

describe(fileNameFor, () => {
  it("names the file after the page title and the local date and time", () => {
    expect(fileNameFor("grid-flex", savedAt)).toBe(
      "grid-flex 20261128-090507.pdf"
    );
  });

  it("replaces characters that cannot appear in a file name", () => {
    expect(fileNameFor('a/b\\c:d*e?"f<g>h|i', savedAt)).toBe(
      "a b c d e f g h i 20261128-090507.pdf"
    );
  });

  it("drops leading and trailing dots and spaces", () => {
    expect(fileNameFor(" ..secret.. ", savedAt)).toBe(
      "secret 20261128-090507.pdf"
    );
  });

  it("falls back to e2p when the title is empty or missing", () => {
    expect(fileNameFor("", savedAt)).toBe("e2p 20261128-090507.pdf");
    expect(fileNameFor(undefined, savedAt)).toBe("e2p 20261128-090507.pdf");
  });
});
