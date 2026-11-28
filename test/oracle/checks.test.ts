import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument, PDFString, StandardFonts } from "pdf-lib";
import { PNG } from "pngjs";
import { afterAll, describe, expect, test } from "vitest";
import { envMismatches } from "./env.ts";
import { parseExpect, parseFuzzy } from "./fixture.ts";
import type { Expected } from "./golden.ts";
import {
  checkLinks,
  checkPages,
  checkQpdf,
  checkSize,
  checkText,
  checkVisual,
  extractText,
  extractUriLinks,
  judge,
  readPdfInfo,
  tokenCoverage,
} from "./judge.ts";
import { MissingToolError, runTool } from "./tools.ts";
import { BANDED_DEFAULTS, compareBanded } from "./visual.ts";

const dir = mkdtempSync(path.join(tmpdir(), "e2p-checks-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type TinyPdf = { readonly text?: string; readonly links?: readonly string[]; readonly pages?: number; readonly sizePt?: readonly [number, number] };

async function tinyPdf(name: string, { text = "", links = [], pages = 1, sizePt = [150, 75] }: TinyPdf): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([...sizePt]);
    if (text) page.drawText(text, { x: 5, y: sizePt[1] - 20, size: 10, font });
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
  const file = path.join(dir, `${name}.pdf`);
  writeFileSync(file, await doc.save());
  return file;
}

function solidPng(width: number, height: number, paint: (x: number, y: number) => number): PNG {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = paint(x, y);
      png.data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return png;
}

const stripes = (offset: number) => (x: number) => ((x + offset) % 20 < 4 ? 0 : 255);

describe("fixture metadata", () => {
  test("parses fuzzy limits and the expected page count", () => {
    expect(parseFuzzy("visual=0.005;band=0.015;text=1")).toEqual({ maxOverall: 0.005, maxWorstBand: 0.015, minTokenCoverage: 1 });
    expect(parseExpect("pages=1")).toEqual({ pages: 1 });
  });

  test("rejects missing, unknown, and out-of-range entries", () => {
    expect(() => parseFuzzy("visual=0.005;band=0.015")).toThrow(/missing text/);
    expect(() => parseFuzzy("visual=0.005;band=0.015;text=1;extra=2")).toThrow(/unexpected entry/);
    expect(() => parseFuzzy("visual=0.005;band=0.015;text=1.5")).toThrow(/at most 1/);
    expect(() => parseExpect("pages=0")).toThrow(/positive integer/);
  });
});

describe("tokenCoverage", () => {
  test("ignores word order, whitespace, and NFKC differences", () => {
    expect(tokenCoverage("列A 値 7", "値7\n列Ａ")).toBe(1);
  });

  test("counts a repeated word once per expected occurrence", () => {
    expect(tokenCoverage("quick quick quick quick", "quick quick quick")).toBe(0.75);
  });

  test("is 1 for an empty expectation", () => {
    expect(tokenCoverage("  ", "anything")).toBe(1);
  });
});

describe("the text check", () => {
  const expected = { text: "Hello oracle world", mustContain: ["oracle"] };

  test("passes when pdftotext finds every word", async () => {
    const pdf = await tinyPdf("text-ok", { text: "Hello oracle world" });
    expect(checkText(extractText(pdf), expected, 1)).toMatchObject({ pass: true, tokenCoverage: 1, missingMust: [] });
  });

  test("fails below the limit and reports missing mustContain tokens", async () => {
    const pdf = await tinyPdf("text-short", { text: "Hello world" });
    const check = checkText(extractText(pdf), expected, 1);
    expect(check.pass).toBe(false);
    expect(check.tokenCoverage).toBeCloseTo(2 / 3);
    expect(check.missingMust).toEqual(["oracle"]);
  });

  test("fails on mustContain alone even when coverage meets the limit", () => {
    expect(checkText("Hello world", expected, 0.5)).toMatchObject({ pass: false, missingMust: ["oracle"] });
  });
});

describe("the visual check", () => {
  test("is zero for identical images and within limits", () => {
    const ref = solidPng(200, 300, stripes(0));
    const check = checkVisual(solidPng(200, 300, stripes(0)), ref, { ignoreRects: [] }, { maxOverall: 0, maxWorstBand: 0, minTokenCoverage: 1 });
    expect(check).toMatchObject({ pass: true, overall: 0, worstBand: 0 });
  });

  test("aligns each band within ±4 px", () => {
    const result = compareBanded(solidPng(200, 300, stripes(0)), solidPng(200, 300, stripes(3)), []);
    expect(result.overall).toBe(0);
  });

  test("fails for a shift larger than the alignment window", () => {
    const ref = solidPng(200, 300, stripes(0));
    const check = checkVisual(solidPng(200, 300, stripes(10)), ref, { ignoreRects: [] }, { maxOverall: 0.01, maxWorstBand: 0.03, minTokenCoverage: 1 });
    expect(check.pass).toBe(false);
    expect(check.overall).toBeGreaterThan(0.1);
  });

  test("leaves ignore rects out of the comparison", () => {
    const ref = solidPng(200, 300, () => 255);
    const got = solidPng(200, 300, (x, y) => (x >= 50 && x < 150 && y >= 100 && y < 200 ? 0 : 255));
    expect(compareBanded(ref, got, []).overall).toBeGreaterThan(0.1);
    expect(compareBanded(ref, got, [{ x: 50, y: 100, width: 100, height: 100 }])).toEqual({ overall: 0, worstBand: 0 });
  });

  test("reports the worst band separately from the overall share", () => {
    const { band, shift } = BANDED_DEFAULTS;
    const height = 8 * band + 2 * shift;
    const ref = solidPng(100, height, () => 255);
    const got = solidPng(100, height, (_, y) => (y < shift + band ? 0 : 255));
    const { overall, worstBand } = compareBanded(ref, got, []);
    expect(worstBand).toBeGreaterThan(0.9);
    expect(overall).toBeLessThan(0.2);
  });
});

describe("the pages and size checks", () => {
  test("read the page count and the CropBox size", async () => {
    const pdf = await tinyPdf("two-pages", { pages: 2, sizePt: [300, 150] });
    const info = readPdfInfo(pdf);
    expect(checkPages(info, 1)).toMatchObject({ pass: false, pages: 2 });
    expect(checkPages(info, 2).pass).toBe(true);
    expect(checkSize(info, { width: 400, height: 200 })).toMatchObject({ pass: true, size: { width: 400, height: 200 } });
  });

  test("fail the size check beyond 2 CSS px", async () => {
    const info = readPdfInfo(await tinyPdf("size", { sizePt: [300, 150] }));
    expect(checkSize(info, { width: 402, height: 198 }).pass).toBe(true);
    expect(checkSize(info, { width: 412, height: 200 }).pass).toBe(false);
  });
});

describe("the links check", () => {
  test("compares URI annotations as a set of URLs", async () => {
    const pdf = await tinyPdf("links", { links: ["https://example.com/a", "https://example.com/a", "https://example.com/b?q=(1)"] });
    const found = extractUriLinks(pdf);
    expect(found).toEqual(["https://example.com/a", "https://example.com/b?q=(1)"]);
    expect(checkLinks(found, ["https://example.com/b?q=(1)", "https://example.com/a"]).pass).toBe(true);
  });

  test("reports missing and unexpected URLs", () => {
    expect(checkLinks(["https://example.com/x"], ["https://example.com/a"])).toEqual({
      kind: "links",
      pass: false,
      missing: ["https://example.com/a"],
      unexpected: ["https://example.com/x"],
    });
  });
});

describe("the qpdf check", () => {
  test("passes a well-formed PDF", async () => {
    expect(checkQpdf(await tinyPdf("qpdf-ok", { text: "ok" })).pass).toBe(true);
  });

  test("fails a PDF with a broken cross-reference table", async () => {
    const good = await tinyPdf("qpdf-broken", { text: "ok" });
    const doc = await PDFDocument.load(readFileSync(good));
    const bytes = Buffer.from(await doc.save({ useObjectStreams: false }));
    const broken = bytes.toString("latin1").replace(/startxref\s+(\d+)/, (_, n: string) => `startxref\n${Number(n) + 7}`);
    const file = path.join(dir, "broken.pdf");
    writeFileSync(file, Buffer.from(broken, "latin1"));
    expect(checkQpdf(file).pass).toBe(false);
  });
});

describe("missing tools", () => {
  test("name the binary that is not on PATH", () => {
    const saved = process.env.PATH;
    process.env.PATH = "";
    try {
      expect(() => runTool("qpdf", ["--version"])).toThrow(MissingToolError);
      expect(() => runTool("qpdf", ["--version"])).toThrow(/needs `qpdf` on PATH/);
    } finally {
      process.env.PATH = saved;
    }
  });
});

describe("judge", () => {
  test("combines every check into one verdict", async () => {
    const pdf = await tinyPdf("judge", { text: "Hello oracle", links: ["https://example.com/a"], sizePt: [150, 75] });
    const refPngPath = path.join(dir, "judge-ref.png");
    writeFileSync(refPngPath, PNG.sync.write(solidPng(400, 200, () => 255)));
    const expected: Expected = {
      text: "Hello oracle",
      mustContain: [],
      links: ["https://example.com/a"],
      ignoreRects: [{ x: 0, y: 0, width: 400, height: 60 }],
      size: { width: 300, height: 100 },
      fonts: [],
    };
    const verdict = judge(pdf, { fuzzy: { maxOverall: 1, maxWorstBand: 1, minTokenCoverage: 1 }, expect: { pages: 1 } }, { refPngPath, expected });
    expect(verdict.checks.map((c) => [c.kind, c.pass])).toEqual([
      ["text", true],
      ["visual", true],
      ["pages", true],
      ["links", true],
      ["size", false],
      ["qpdf", true],
    ]);
    expect(verdict.pass).toBe(false);
  });
});

describe("envMismatches", () => {
  const reference = { os: "macOS 26.5.2 (arm64)", chromium: "158.0.8127.18", playwright: "1.65.0" };

  test("reports nothing when the run matches the environment the references were taken in", () => {
    expect(envMismatches(reference, { ...reference })).toEqual([]);
  });

  test("names each field that differs from the reference environment", () => {
    const mismatches = envMismatches(reference, { ...reference, os: "Linux 6.8.0 (x64)", chromium: "159.0.1.2" });
    expect(mismatches).toHaveLength(2);
    expect(mismatches.join("\n")).toMatch(/os: .*macOS 26\.5\.2.*Linux 6\.8\.0/);
    expect(mismatches.join("\n")).toMatch(/chromium: .*158\.0\.8127\.18.*159\.0\.1\.2/);
  });
});
