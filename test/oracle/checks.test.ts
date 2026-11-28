import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { PDFDocument, PDFString, StandardFonts } from "pdf-lib";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";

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
import { loadFixture } from "./fixture-catalog.ts";
import { compareEvidence } from "./judge.ts";
import {
  extractUriLinks,
  parseBboxWords,
  readFirstPageWords,
  readPdfEvidence,
  readPdfInfo,
  readQpdfStatus,
} from "./pdf-evidence.ts";
import {
  appendBlankPage,
  breakCrossReference,
  extendPage,
  prependToContent,
} from "./pdf-transforms.ts";
import { failingClauses, judgePolicy } from "./policy.ts";
import { MissingToolError, runTool } from "./tools.ts";
import { pinRegressions } from "./verdict-pins.ts";
import { BANDED_DEFAULTS, compareBanded, maskRects } from "./visual.ts";
import { matchWords } from "./word-match.ts";

const dir = mkdtempSync(path.join(tmpdir(), "e2p-checks-"));

interface TinyPdf {
  readonly text?: string;
  readonly links?: readonly string[];
  readonly pages?: number;
  readonly sizePt?: readonly [number, number];
}

const tinyPdfBytes = async ({
  text = "",
  links = [],
  pages = 1,
  sizePt = [150, 75],
}: TinyPdf) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([...sizePt]);

    if (text) {
      page.drawText(text, { x: 6, y: sizePt[1] - 20, size: 10, font });
    }

    for (const uri of links) {
      const annot = doc.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [0, 0, 50, 20],
        Border: [0, 0, 0],
        A: { Type: "Action", S: "URI", URI: PDFString.of(uri) },
      });

      page.node.addAnnot(doc.context.register(annot));
    }
  }

  return await doc.save();
};

const writeTemp = (name: string, bytes: Uint8Array) => {
  const file = path.join(dir, `${name}.pdf`);

  writeFileSync(file, bytes);

  return file;
};

const tinyPdf = async (name: string, spec: TinyPdf) =>
  writeTemp(name, await tinyPdfBytes(spec));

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

const failing = (screen: Partial<ScreenEvidence>, pdf: Partial<PdfEvidence>) =>
  failingClauses(
    judgePolicy({ screen: screenOf(screen), pdf: pdfOf(pdf) }, darwin)
  );

describe("the oracle", () => {
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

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

    it("takes a fixture's override from its e2p-fuzzy meta, and its measured basis agrees", () => {
      const { calibrationOverride } = loadFixture("canvas");

      expect(calibrationOverride).toStrictEqual(
        Object.fromEntries(
          Object.entries(OVERRIDE_BASIS.canvas ?? {}).map(([name, limit]) => [
            name,
            limit.value,
          ])
        )
      );
      expect(loadFixture("dark").calibrationOverride).toStrictEqual({});
      expect(calibrationFor("darwin", calibrationOverride)).toMatchObject({
        ...calibrationOverride,
        wordXPx: CALIBRATION.darwin.limits.wordXPx.value,
      });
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

  describe("the PDF evidence", () => {
    it("reads words with boxes in CSS px, links, page count, size, and qpdf status", async () => {
      const pdf = await tinyPdf("evidence", {
        text: "Hello oracle",
        links: ["https://example.com/a", "https://example.com/b?q=(1)"],
        sizePt: [300, 150],
      });

      const evidence = readPdfEvidence(pdf);

      expect(evidence.words.map((w) => w.text)).toStrictEqual([
        "Hello",
        "oracle",
      ]);
      expect(evidence.words[0]?.box[0]).toBeCloseTo(8, 0);
      expect(evidence.links).toStrictEqual([
        "https://example.com/a",
        "https://example.com/b?q=(1)",
      ]);
      expect(evidence).toMatchObject({
        pages: 1,
        pageSize: { width: 400, height: 200 },
        qpdf: { status: 0 },
      });
      expect(PNG.sync.read(Buffer.from(evidence.raster)).width).toBe(800);
    });

    it("decodes the entities pdftotext writes", () => {
      expect(
        parseBboxWords(
          '<word xMin="0.75" yMin="1.5" xMax="7.5" yMax="15">a&amp;b&lt;&quot;</word>'
        )
      ).toStrictEqual([{ text: 'a&b<"', box: [1, 2, 10, 20] }]);
    });

    it("lists each URI once", async () => {
      const pdf = await tinyPdf("links", {
        links: ["https://example.com/a", "https://example.com/a"],
      });

      expect(extractUriLinks(pdf)).toStrictEqual(["https://example.com/a"]);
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

  describe("the PDF mutations", () => {
    it("break the cross-reference table so that qpdf warns", async () => {
      const broken = writeTemp(
        "broken",
        await breakCrossReference(await tinyPdfBytes({ text: "ok" }))
      );

      expect(readQpdfStatus(broken).status).not.toBe(0);
      expect(readFirstPageWords(broken).map((w) => w.text)).toStrictEqual([
        "ok",
      ]);
    });

    it("append a blank page of the same size", async () => {
      const pdf = writeTemp(
        "blank-page",
        await appendBlankPage(await tinyPdfBytes({ text: "ok" }))
      );

      expect(readPdfInfo(pdf)).toStrictEqual({
        pages: 2,
        pageSize: { width: 200, height: 100 },
      });
    });

    it("extend the page to the right and down, keeping the words in place", async () => {
      const original = await tinyPdfBytes({ text: "ok" });
      const pdf = writeTemp("margin", await extendPage(original, 8));
      const before = readFirstPageWords(writeTemp("margin-before", original));

      expect(readPdfInfo(pdf).pageSize).toStrictEqual({
        width: 208,
        height: 108,
      });
      expect(readFirstPageWords(pdf)).toStrictEqual(before);
    });

    it("draw the text narrower without moving its start", async () => {
      const original = await tinyPdfBytes({ text: "Hello" });

      const narrow = writeTemp(
        "narrow",
        await prependToContent(original, "50 Tz\n")
      );

      const [before] = readFirstPageWords(writeTemp("narrow-before", original));
      const [after] = readFirstPageWords(narrow);

      expect(after?.box[0]).toBeCloseTo(before?.box[0] ?? Number.NaN, 1);
      expect((after?.box[2] ?? 0) - (after?.box[0] ?? 0)).toBeCloseTo(
        ((before?.box[2] ?? 0) - (before?.box[0] ?? 0)) / 2,
        0
      );
    });
  });

  describe(compareEvidence, () => {
    it("finds two PDFs with the same evidence equivalent", () => {
      expect(
        compareEvidence(pdfOf(), pdfOf(), screenOf(), darwin).differences
      ).toStrictEqual([]);
    });

    it("names what differs", () => {
      const moved = pdfOf({ words: [wordAt("Hello", [5, -4.5, 55, 15.5])] });

      expect(
        compareEvidence(pdfOf(), moved, screenOf(), darwin).differences
      ).toStrictEqual(["a word box moved by 5.00 px"]);
    });
  });

  describe(pinRegressions, () => {
    it("accepts a mutant that fails a clause that took over one of its failed checks", () => {
      expect(
        pinRegressions(
          {
            "x/good": { text: "pass" },
            "x/offset": { visual: "fail", text: "fail" },
          },
          new Map([
            ["x/good", []],
            ["x/offset", ["text-selectable"]],
          ])
        )
      ).toStrictEqual([]);
    });

    it("reports a failing good PDF and a mutant that now passes", () => {
      expect(
        pinRegressions(
          { "x/good": { text: "pass" }, "x/shrink": { size: "fail" } },
          new Map([
            ["x/good", ["graphics-match"]],
            ["x/shrink", ["words-in-place"]],
          ])
        )
      ).toStrictEqual([
        "x/good: a good PDF fails graphics-match",
        "x/shrink: failed size before, but single-page-fit pass now",
      ]);
    });
  });

  describe("missing tools", () => {
    it("name the binary that is not on PATH", () => {
      const saved = process.env.PATH;

      process.env.PATH = "";

      try {
        expect(() => runTool("qpdf", ["--version"])).toThrow(MissingToolError);
        expect(() => runTool("qpdf", ["--version"])).toThrow(
          /needs `qpdf` on PATH/u
        );
      } finally {
        process.env.PATH = saved;
      }
    });
  });
});
