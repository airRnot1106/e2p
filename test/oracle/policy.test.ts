import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";

import {
  CALIBRATION,
  calibrationFor,
  leavesMutantHeadroom,
  osFamily,
  OVERRIDE_BASIS,
  parseCalibrationOverride,
  placeLimit,
} from "./calibration.ts";
import type { Limit } from "./calibration.ts";
import type {
  Box,
  PdfEvidence,
  PdfWord,
  ScreenChar,
  ScreenEvidence,
} from "./evidence.ts";
import {
  extensionPagePadding,
  failingClauses,
  judgePolicy,
  NO_PADDING,
} from "./policy.ts";
import type { PagePadding } from "./policy.ts";
import {
  BANDED_DEFAULTS,
  compareBanded,
  DEVICE_SCALE_FACTOR,
  maskRects,
} from "./visual.ts";
import { matchWords } from "./word-match.ts";

const solidPng = (
  width: number,
  height: number,
  paint: (x: number, y: number) => number
) => {
  const png = new PNG({ width, height });

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = paint(x, y);
      png.data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }

  return png;
};

const pngBytes = (png: PNG) => new Uint8Array(PNG.sync.write(png));

const stripes = (offset: number) => (x: number) =>
  (x + offset) % 20 < 4 ? 0 : 255;

const CHAR_WIDTH = 10;
const LINE_HEIGHT = 20;

const charsOf = (text: string, x = 0, y = 0) =>
  // oxlint-disable-next-line typescript/no-misused-spread -- the screen side holds one entry per code point
  [...text].map((char, i) => {
    const c: ScreenChar = {
      char,
      box: [x + i * CHAR_WIDTH, y, x + (i + 1) * CHAR_WIDTH, y + LINE_HEIGHT],
    };

    return c;
  });

const wordAt = (text: string, box: Box) => {
  const w: PdfWord = { text, box };

  return w;
};

const WHITE = pngBytes(solidPng(200, 100, () => 255));

const screenOf = (over: Partial<ScreenEvidence> = {}) => {
  const screen: ScreenEvidence = {
    size: { width: 100, height: 50 },
    chars: charsOf("Hello"),
    links: [],
    mustContain: [],
    ignoreRects: [],
    screenshot: WHITE,
    ...over,
  };

  return screen;
};

const pdfOf = (over: Partial<PdfEvidence> = {}) => {
  const pdf: PdfEvidence = {
    qpdf: { status: 0, message: "No syntax or stream encoding errors found" },
    pages: 1,
    pageSize: { width: 100, height: 50 },
    words: [wordAt("Hello", [0, -4.5, 50, 15.5])],
    links: [],
    raster: WHITE,
    ...over,
  };

  return pdf;
};

const darwin = calibrationFor("darwin");

const namedLimits = (
  owner: string,
  limits: Readonly<Partial<Record<string, Limit>>>
) =>
  Object.entries(limits).flatMap(([name, limit]) =>
    limit ? [[`${owner} ${name}`, limit] as const] : []
  );

const failing = (
  screen: Partial<ScreenEvidence>,
  pdf: Partial<PdfEvidence>,
  padding: PagePadding = NO_PADDING
) =>
  failingClauses(
    judgePolicy({ screen: screenOf(screen), pdf: pdfOf(pdf) }, darwin, padding)
  );

describe("the oracle", () => {
  describe("the calibration", () => {
    const limits = [
      ...Object.entries(CALIBRATION).flatMap(([os, record]) =>
        namedLimits(os, record.limits)
      ),
      ...Object.entries(OVERRIDE_BASIS).flatMap(([fixture, overrides]) =>
        namedLimits(fixture, overrides)
      ),
    ];

    it.for(limits)(
      "places %s by the rule and leaves the mutant headroom",
      ([, limit]) => {
        expect(limit.value).toBe(placeLimit(limit.basis));
        expect(leavesMutantHeadroom(limit)).toBeTruthy();
      }
    );

    it("keeps every word of the good PDFs inside the vertical offset band", () => {
      for (const { wordYBand } of Object.values(CALIBRATION)) {
        expect(wordYBand.min).toBeLessThanOrEqual(wordYBand.basis.goodMin);
        expect(wordYBand.max).toBeGreaterThanOrEqual(wordYBand.basis.goodMax);
      }
    });

    it("rejects unknown and negative override entries", () => {
      expect(parseCalibrationOverride("graphicsOverall=0.02")).toStrictEqual({
        graphicsOverall: 0.02,
      });
      expect(() => parseCalibrationOverride("visual=0.005")).toThrow(
        /unexpected entry/u
      );
      expect(() => parseCalibrationOverride("wordXPx=-1")).toThrow(
        /non-negative/u
      );
    });

    it("knows only the OS families it was measured on", () => {
      expect(osFamily("darwin")).toBe("darwin");
      expect(osFamily("linux")).toBe("linux");
      expect(() => osFamily("win32")).toThrow(/no calibration/u);
    });
  });

  describe(matchWords, () => {
    it("pairs words with the screen characters they spell, in any order", () => {
      const chars = [...charsOf("左上", 0, 0), ...charsOf("右上", 100, 0)];

      const { matches, unmatchedWords, matchedChars } = matchWords(chars, [
        wordAt("右上", [100, 0, 120, 20]),
        wordAt("左上", [0, 0, 20, 20]),
      ]);

      expect(matches.map((m) => m.screenBox)).toStrictEqual([
        [100, 0, 120, 20],
        [0, 0, 20, 20],
      ]);
      expect(unmatchedWords).toStrictEqual([]);
      expect(matchedChars.size).toBe(4);
    });

    it("compares under NFKC and claims each character once", () => {
      const { matches, unmatchedWords } = matchWords(charsOf("AB"), [
        wordAt("ＡＢ", [0, 0, 20, 20]),
        wordAt("AB", [0, 0, 20, 20]),
      ]);

      expect(matches).toHaveLength(1);
      expect(unmatchedWords.map((w) => w.text)).toStrictEqual(["AB"]);
    });
  });

  describe(judgePolicy, () => {
    it("passes when the evidence of both sides agrees", () => {
      expect(failing({}, {})).toStrictEqual([]);
    });

    it("fails well-formed on a qpdf warning", () => {
      expect(
        failing(
          {},
          { qpdf: { status: 3, message: "WARNING: file is damaged" } }
        )
      ).toStrictEqual(["well-formed"]);
    });

    it("fails text-selectable when a visible character or a required token is not in the PDF", () => {
      expect(failing({ chars: charsOf("Hello!") }, {})).toStrictEqual([
        "text-selectable",
      ]);
      expect(failing({ mustContain: ["oracle"] }, {})).toStrictEqual([
        "text-selectable",
      ]);
    });

    it("fails links-preserved on a missing or an unexpected URL", () => {
      expect(failing({ links: ["https://example.com/a"] }, {})).toStrictEqual([
        "links-preserved",
      ]);
      expect(failing({}, { links: ["https://example.com/x"] })).toStrictEqual([
        "links-preserved",
      ]);
    });

    it("fails single-page-fit on a second page or a size beyond the limit", () => {
      expect(failing({}, { pages: 2 })).toStrictEqual(["single-page-fit"]);
      expect(
        failing(
          {},
          { pageSize: { width: 100, height: 50 + darwin.pageSizePx + 0.5 } }
        )
      ).toStrictEqual(["single-page-fit"]);
      expect(
        failing(
          {},
          { pageSize: { width: 100 + darwin.pageSizePx, height: 50 } }
        )
      ).toStrictEqual([]);
    });

    it("fails words-in-place when a word moves sideways or out of the vertical band", () => {
      expect(
        failing({}, { words: [wordAt("Hello", [3, -4.5, 53, 15.5])] })
      ).toStrictEqual(["words-in-place"]);
      expect(
        failing({}, { words: [wordAt("Hello", [0, 5, 50, 25])] })
      ).toStrictEqual(["words-in-place"]);
    });

    it("fails graphics-match on a difference outside the masked text", () => {
      const blot = pngBytes(
        solidPng(200, 100, (x, y) => (x >= 120 && y >= 40 ? 0 : 255))
      );

      expect(failing({}, { raster: blot })).toStrictEqual(["graphics-match"]);
    });

    it("ignores a difference inside the masked text", () => {
      const inText = pngBytes(
        solidPng(200, 100, (x, y) => (x < 100 && y < 40 ? 0 : 255))
      );

      expect(failing({}, { raster: inText })).toStrictEqual([]);
    });
  });

  describe("a page with padding around the target", () => {
    const padding: PagePadding = { top: 16, right: 8, bottom: 8, left: 8 };
    const left = padding.left * DEVICE_SCALE_FACTOR;
    const top = padding.top * DEVICE_SCALE_FACTOR;
    const screenshot = pngBytes(solidPng(200, 100, stripes(0)));

    const paddedRaster = pngBytes(
      solidPng(232, 148, (x, y) => {
        const inside = x >= left && x < left + 200 && y >= top && y < top + 100;

        return inside ? stripes(0)(x - left) : 255;
      })
    );

    const padded: Partial<PdfEvidence> = {
      pageSize: { width: 116, height: 74 },
      words: [wordAt("Hello", [8, 11.5, 58, 31.5])],
      raster: paddedRaster,
    };

    it("passes every clause when the policy is given that padding", () => {
      expect(failing({ screenshot }, padded, padding)).toStrictEqual([]);
    });

    it("fails the size, the word positions, and the graphics when the policy expects no padding", () => {
      expect(failing({ screenshot }, padded)).toStrictEqual([
        "single-page-fit",
        "words-in-place",
        "graphics-match",
      ]);
    });

    it("fails single-page-fit when the page lacks the expected padding", () => {
      expect(
        failing({}, { pageSize: { width: 100, height: 50 } }, padding)
      ).toContain("single-page-fit");
    });
  });

  describe(extensionPagePadding, () => {
    it("pads 16 px at the top and 8 px on the other sides when the viewport is at least 16 px wider than the target", () => {
      expect(extensionPagePadding(400, 1280)).toStrictEqual({
        top: 16,
        right: 8,
        bottom: 8,
        left: 8,
      });
    });

    it("pads the left side up to 8 px from the room beside the target and the right side with what is left", () => {
      expect(extensionPagePadding(1268, 1280)).toMatchObject({
        left: 8,
        right: 4,
      });
      expect(extensionPagePadding(1275, 1280)).toMatchObject({
        left: 5,
        right: 0,
      });
    });

    it("drops the horizontal padding for a target as wide as the viewport", () => {
      expect(extensionPagePadding(1280, 1280)).toStrictEqual({
        top: 16,
        right: 0,
        bottom: 8,
        left: 0,
      });
    });
  });

  describe("the mask", () => {
    it("covers each text box padded by two device pixels, and each ignored rect", () => {
      expect(
        maskRects([[1, 1, 2, 2]], [{ x: 0, y: 0, width: 3, height: 3 }], 2)
      ).toStrictEqual([
        { x: 0, y: 0, width: 6, height: 6 },
        { x: 0, y: 0, width: 6, height: 6 },
      ]);
    });
  });

  describe(compareBanded, () => {
    it("is zero for identical images", () => {
      expect(
        compareBanded(
          solidPng(200, 300, stripes(0)),
          solidPng(200, 300, stripes(0)),
          []
        )
      ).toStrictEqual({ overall: 0, worstBand: 0 });
    });

    it("aligns each band within ±4 px", () => {
      const result = compareBanded(
        solidPng(200, 300, stripes(0)),
        solidPng(200, 300, stripes(3)),
        []
      );

      expect(result.overall).toBe(0);
    });

    it("counts a shift larger than the alignment window", () => {
      expect(
        compareBanded(
          solidPng(200, 300, stripes(0)),
          solidPng(200, 300, stripes(10)),
          []
        ).overall
      ).toBeGreaterThan(0.1);
    });

    it("leaves masked rects out of the comparison", () => {
      const ref = solidPng(200, 300, () => 255);

      const got = solidPng(200, 300, (x, y) =>
        x >= 50 && x < 150 && y >= 100 && y < 200 ? 0 : 255
      );

      expect(compareBanded(ref, got, []).overall).toBeGreaterThan(0.1);
      expect(
        compareBanded(ref, got, [{ x: 50, y: 100, width: 100, height: 100 }])
      ).toStrictEqual({ overall: 0, worstBand: 0 });
    });

    it("reports the worst band separately from the overall share", () => {
      const { band, shift } = BANDED_DEFAULTS;
      const height = 8 * band + 2 * shift;
      const ref = solidPng(100, height, () => 255);
      const got = solidPng(100, height, (_, y) => (y < shift + band ? 0 : 255));
      const { overall, worstBand } = compareBanded(ref, got, []);
      expect(worstBand).toBeGreaterThan(0.9);
      expect(overall).toBeLessThan(0.2);
    });
  });
});
