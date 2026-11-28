import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { PNG } from "pngjs";

import type { Fixture } from "./fixture-catalog.ts";
import type { CssSize, Expected, Golden } from "./golden.ts";
import { RASTER_DPI } from "./page.ts";
import { runTool, runToolOrThrow } from "./tools.ts";
import { compareBanded } from "./visual.ts";

export const SIZE_TOLERANCE_PX = 2;
const PT_PER_CSS_PX = 0.75;

export type CheckKind = "text" | "visual" | "pages" | "links" | "size" | "qpdf";

export interface TextCheck {
  readonly kind: "text";
  readonly pass: boolean;
  readonly tokenCoverage: number;
  readonly minTokenCoverage: number;
  readonly missingMust: readonly string[];
}

export interface VisualCheck {
  readonly kind: "visual";
  readonly pass: boolean;
  readonly overall: number;
  readonly worstBand: number;
  readonly maxOverall: number;
  readonly maxWorstBand: number;
}

export interface PagesCheck {
  readonly kind: "pages";
  readonly pass: boolean;
  readonly pages: number;
  readonly expectedPages: number;
}

export interface LinksCheck {
  readonly kind: "links";
  readonly pass: boolean;
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
}

export interface SizeCheck {
  readonly kind: "size";
  readonly pass: boolean;
  readonly size: CssSize;
  readonly expectedSize: CssSize;
  readonly tolerancePx: number;
}

export interface QpdfCheck {
  readonly kind: "qpdf";
  readonly pass: boolean;
  readonly status: number;
  readonly message: string;
}

export type Check =
  | TextCheck
  | VisualCheck
  | PagesCheck
  | LinksCheck
  | SizeCheck
  | QpdfCheck;

export interface Verdict {
  readonly pass: boolean;
  readonly checks: readonly Check[];
}

const WHITESPACE = /\s+/gu;
const WORD_SEPARATOR = /\s+/u;
const PAGES_LINE = /^Pages:\s+(?<pages>\d+)/mu;

const CROP_BOX_LINE =
  /^CropBox:\s+(?<x0>[-\d.]+)\s+(?<y0>[-\d.]+)\s+(?<x1>[-\d.]+)\s+(?<y1>[-\d.]+)/mu;

const QPDF_WARNING = /WARNING/iu;
const OCTAL_ESCAPE = /^[0-7]{1,3}/u;
const URI_KEY = /\/URI\s*/gu;
const QPDF_STATUS_WARNINGS_ONLY = 3;

export const normalizeText = (s: string) =>
  s.normalize("NFKC").replaceAll(WHITESPACE, "");

const countOccurrences = (haystack: string, needle: string) => {
  let n = 0;

  for (
    let i = haystack.indexOf(needle);
    i !== -1;
    i = haystack.indexOf(needle, i + needle.length)
  ) {
    n += 1;
  }

  return n;
};

export const tokenCoverage = (expectedText: string, extractedText: string) => {
  const got = normalizeText(extractedText);
  const wanted = new Map<string, number>();
  let total = 0;

  for (const word of expectedText
    .split(WORD_SEPARATOR)
    .map(normalizeText)
    .filter(Boolean)) {
    wanted.set(word, (wanted.get(word) ?? 0) + 1);
    total += 1;
  }

  if (total === 0) {
    return 1;
  }

  let found = 0;

  for (const [word, k] of wanted) {
    found += Math.min(k, countOccurrences(got, word));
  }

  return found / total;
};

export const extractText = (pdfPath: string) =>
  runToolOrThrow("pdftotext", [
    "-enc",
    // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- pdftotext only knows the encoding name UTF-8
    "UTF-8",
    "-cropbox",
    "-remove-hyphens",
    "none",
    pdfPath,
    "-",
  ]);

export const checkText = (
  extracted: string,
  expected: Pick<Expected, "text" | "mustContain">,
  minTokenCoverage: number
) => {
  const coverage = tokenCoverage(expected.text, extracted);
  const got = normalizeText(extracted);

  const missingMust = expected.mustContain.filter(
    (t) => !got.includes(normalizeText(t))
  );

  const check: TextCheck = {
    kind: "text",
    pass: coverage >= minTokenCoverage && missingMust.length === 0,
    tokenCoverage: coverage,
    minTokenCoverage,
    missingMust,
  };

  return check;
};

export const rasterizeFirstPage = (pdfPath: string, dir: string) => {
  const base = path.join(dir, "page1");

  runToolOrThrow("pdftoppm", [
    "-png",
    "-cropbox",
    "-r",
    String(RASTER_DPI),
    "-f",
    "1",
    "-l",
    "1",
    "-singlefile",
    pdfPath,
    base,
  ]);

  return PNG.sync.read(readFileSync(`${base}.png`));
};

export const checkVisual = (
  page: PNG,
  ref: PNG,
  expected: Pick<Expected, "ignoreRects">,
  fuzzy: Fixture["fuzzy"]
) => {
  const { overall, worstBand } = compareBanded(ref, page, expected.ignoreRects);

  const check: VisualCheck = {
    kind: "visual",
    pass: overall <= fuzzy.maxOverall && worstBand <= fuzzy.maxWorstBand,
    overall,
    worstBand,
    maxOverall: fuzzy.maxOverall,
    maxWorstBand: fuzzy.maxWorstBand,
  };

  return check;
};

interface PdfInfo {
  readonly pages: number;
  readonly cropBoxPt: { readonly width: number; readonly height: number };
}

export const readPdfInfo = (pdfPath: string) => {
  const out = runToolOrThrow("pdfinfo", ["-box", pdfPath]);
  const pages = PAGES_LINE.exec(out)?.groups?.pages;
  const crop = CROP_BOX_LINE.exec(out)?.groups;

  if (
    pages === undefined ||
    crop?.x0 === undefined ||
    crop.y0 === undefined ||
    crop.x1 === undefined ||
    crop.y1 === undefined
  ) {
    throw new Error(
      `could not read page count or CropBox from pdfinfo output:\n${out}`
    );
  }

  const info: PdfInfo = {
    pages: Number(pages),
    cropBoxPt: {
      width: Number(crop.x1) - Number(crop.x0),
      height: Number(crop.y1) - Number(crop.y0),
    },
  };

  return info;
};

export const checkPages = (info: PdfInfo, expectedPages: number) => {
  const check: PagesCheck = {
    kind: "pages",
    pass: info.pages === expectedPages,
    pages: info.pages,
    expectedPages,
  };

  return check;
};

export const checkSize = (
  info: PdfInfo,
  expectedSize: CssSize,
  tolerancePx = SIZE_TOLERANCE_PX
) => {
  const size = {
    width: info.cropBoxPt.width / PT_PER_CSS_PX,
    height: info.cropBoxPt.height / PT_PER_CSS_PX,
  };

  const pass =
    Math.abs(size.width - expectedSize.width) <= tolerancePx &&
    Math.abs(size.height - expectedSize.height) <= tolerancePx;

  const check: SizeCheck = {
    kind: "size",
    pass,
    size,
    expectedSize,
    tolerancePx,
  };

  return check;
};

export const checkQpdf = (pdfPath: string) => {
  const { status, stdout, stderr } = runTool("qpdf", ["--check", pdfPath]);
  const message = `${stdout}${stderr}`.trim();

  const check: QpdfCheck = {
    kind: "qpdf",
    pass: status === 0 && !QPDF_WARNING.test(message),
    status,
    message,
  };

  return check;
};

const PDF_STRING_ESCAPES = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["b", "\b"],
  ["f", "\f"],
]);

const readPdfString = (raw: string, i: number) => {
  if (raw[i] === "<") {
    const end = raw.indexOf(">", i);
    const hex = raw.slice(i + 1, end).replaceAll(WHITESPACE, "");

    return Buffer.from(hex.length % 2 === 1 ? `${hex}0` : hex, "hex").toString(
      "latin1"
    );
  }

  if (raw[i] !== "(") {
    return null;
  }

  let out = "";
  let depth = 1;

  for (let j = i + 1; j < raw.length; j += 1) {
    const c = raw.charAt(j);

    if (c === "\\") {
      j += 1;

      const next = raw.charAt(j);
      const octal = OCTAL_ESCAPE.exec(raw.slice(j, j + 3));

      if (octal) {
        out += String.fromCodePoint(Number.parseInt(octal[0], 8));
        j += octal[0].length - 1;
      } else if (next !== "\n") {
        out += PDF_STRING_ESCAPES.get(next) ?? next;
      }

      continue;
    }

    if (c === "(") {
      depth += 1;
    }

    if (c === ")") {
      depth -= 1;

      if (depth === 0) {
        return out;
      }
    }

    out += c;
  }

  return null;
};

export const extractUriLinks = (pdfPath: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), "e2p-qdf-"));

  try {
    const qdf = path.join(dir, "out.qdf");

    const { status, stderr } = runTool("qpdf", [
      "--qdf",
      "--object-streams=disable",
      pdfPath,
      qdf,
    ]);

    // WARNING: qpdf exits with 3 when it only warned, and it still writes the output
    if (status !== 0 && status !== QPDF_STATUS_WARNINGS_ONLY) {
      throw new Error(`qpdf --qdf failed with ${status}: ${stderr.trim()}`);
    }

    const raw = readFileSync(qdf, "latin1");
    const links = new Set<string>();

    for (const m of raw.matchAll(URI_KEY)) {
      const uri = readPdfString(raw, m.index + m[0].length);

      if (uri !== null) {
        links.add(uri);
      }
    }

    return [...links].toSorted();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const checkLinks = (
  found: readonly string[],
  expectedLinks: readonly string[]
) => {
  const got = new Set(found);
  const want = new Set(expectedLinks);
  const missing = [...want].filter((u) => !got.has(u)).toSorted();
  const unexpected = [...got].filter((u) => !want.has(u)).toSorted();

  const check: LinksCheck = {
    kind: "links",
    pass: missing.length === 0 && unexpected.length === 0,
    missing,
    unexpected,
  };

  return check;
};

export const judge = (
  pdfPath: string,
  fixture: Pick<Fixture, "fuzzy" | "expect">,
  golden: Golden
) => {
  const { expected } = golden;
  const info = readPdfInfo(pdfPath);
  const dir = mkdtempSync(path.join(tmpdir(), "e2p-judge-"));
  let visual: VisualCheck;

  try {
    const page = rasterizeFirstPage(pdfPath, dir);

    visual = checkVisual(
      page,
      PNG.sync.read(readFileSync(golden.refPngPath)),
      expected,
      fixture.fuzzy
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const checks: Check[] = [
    checkText(extractText(pdfPath), expected, fixture.fuzzy.minTokenCoverage),
    visual,
    checkPages(info, fixture.expect.pages),
    checkLinks(extractUriLinks(pdfPath), expected.links),
    checkSize(info, expected.size),
    checkQpdf(pdfPath),
  ];

  const verdict: Verdict = { pass: checks.every((c) => c.pass), checks };

  return verdict;
};

const formatRatio = (n: number) => n.toFixed(4);

export const formatCheck = (c: Check) => {
  const mark = c.pass ? "PASS" : "FAIL";

  switch (c.kind) {
    case "text": {
      return `${mark} text    tokenCoverage ${formatRatio(c.tokenCoverage)} (min ${c.minTokenCoverage})${c.missingMust.length > 0 ? `, missing ${JSON.stringify(c.missingMust)}` : ""}`;
    }

    case "visual": {
      return `${mark} visual  overall ${formatRatio(c.overall)} (max ${c.maxOverall}), worst band ${formatRatio(c.worstBand)} (max ${c.maxWorstBand})`;
    }

    case "pages": {
      return `${mark} pages   ${c.pages} (expected ${c.expectedPages})`;
    }

    case "links": {
      return `${mark} links   missing ${JSON.stringify(c.missing)}, unexpected ${JSON.stringify(c.unexpected)}`;
    }

    case "size": {
      return `${mark} size    ${c.size.width.toFixed(1)}×${c.size.height.toFixed(1)} CSS px (expected ${c.expectedSize.width}×${c.expectedSize.height} ±${c.tolerancePx})`;
    }

    case "qpdf": {
      return `${mark} qpdf    status ${c.status}${c.pass ? "" : `: ${c.message.split("\n").slice(0, 3).join(" / ")}`}`;
    }

    default: {
      throw new Error(`unknown check: ${JSON.stringify(c satisfies never)}`);
    }
  }
};
