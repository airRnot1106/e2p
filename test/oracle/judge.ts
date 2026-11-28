import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import type { Fixture } from "./fixture.ts";
import type { CssSize, Expected, Golden } from "./golden.ts";
import { RASTER_DPI } from "./page.ts";
import { runTool, runToolOrThrow } from "./tools.ts";
import { compareBanded } from "./visual.ts";

export const SIZE_TOLERANCE_PX = 2;
const PT_PER_CSS_PX = 0.75;

export type CheckKind = "text" | "visual" | "pages" | "links" | "size" | "qpdf";

export type TextCheck = {
  readonly kind: "text";
  readonly pass: boolean;
  readonly tokenCoverage: number;
  readonly minTokenCoverage: number;
  readonly missingMust: readonly string[];
};
export type VisualCheck = {
  readonly kind: "visual";
  readonly pass: boolean;
  readonly overall: number;
  readonly worstBand: number;
  readonly maxOverall: number;
  readonly maxWorstBand: number;
};
export type PagesCheck = { readonly kind: "pages"; readonly pass: boolean; readonly pages: number; readonly expectedPages: number };
export type LinksCheck = {
  readonly kind: "links";
  readonly pass: boolean;
  readonly missing: readonly string[];
  readonly unexpected: readonly string[];
};
export type SizeCheck = {
  readonly kind: "size";
  readonly pass: boolean;
  readonly size: CssSize;
  readonly expectedSize: CssSize;
  readonly tolerancePx: number;
};
export type QpdfCheck = { readonly kind: "qpdf"; readonly pass: boolean; readonly status: number; readonly message: string };

export type Check = TextCheck | VisualCheck | PagesCheck | LinksCheck | SizeCheck | QpdfCheck;

export type Verdict = { readonly pass: boolean; readonly checks: readonly Check[] };

export const normalizeText = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

function countOccurrences(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n++;
  return n;
}

export function tokenCoverage(expectedText: string, extractedText: string): number {
  const got = normalizeText(extractedText);
  const wanted = new Map<string, number>();
  let total = 0;
  for (const word of expectedText.split(/\s+/).map(normalizeText).filter(Boolean)) {
    wanted.set(word, (wanted.get(word) ?? 0) + 1);
    total++;
  }
  if (total === 0) return 1;
  let found = 0;
  for (const [word, k] of wanted) found += Math.min(k, countOccurrences(got, word));
  return found / total;
}

export function extractText(pdfPath: string): string {
  return runToolOrThrow("pdftotext", ["-enc", "UTF-8", "-cropbox", "-remove-hyphens", "none", pdfPath, "-"]);
}

export function checkText(extracted: string, expected: Pick<Expected, "text" | "mustContain">, minTokenCoverage: number): TextCheck {
  const coverage = tokenCoverage(expected.text, extracted);
  const got = normalizeText(extracted);
  const missingMust = expected.mustContain.filter((t) => !got.includes(normalizeText(t)));
  return { kind: "text", pass: coverage >= minTokenCoverage && missingMust.length === 0, tokenCoverage: coverage, minTokenCoverage, missingMust };
}

export function rasterizeFirstPage(pdfPath: string, dir: string): PNG {
  const base = path.join(dir, "page1");
  runToolOrThrow("pdftoppm", ["-png", "-cropbox", "-r", String(RASTER_DPI), "-f", "1", "-l", "1", "-singlefile", pdfPath, base]);
  return PNG.sync.read(readFileSync(`${base}.png`));
}

export function checkVisual(page: PNG, ref: PNG, expected: Pick<Expected, "ignoreRects">, fuzzy: Fixture["fuzzy"]): VisualCheck {
  const { overall, worstBand } = compareBanded(ref, page, expected.ignoreRects);
  return {
    kind: "visual",
    pass: overall <= fuzzy.maxOverall && worstBand <= fuzzy.maxWorstBand,
    overall,
    worstBand,
    maxOverall: fuzzy.maxOverall,
    maxWorstBand: fuzzy.maxWorstBand,
  };
}

type PdfInfo = { readonly pages: number; readonly cropBoxPt: { readonly width: number; readonly height: number } };

export function readPdfInfo(pdfPath: string): PdfInfo {
  const out = runToolOrThrow("pdfinfo", ["-box", pdfPath]);
  const pages = /^Pages:\s+(\d+)/m.exec(out);
  const crop = /^CropBox:\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/m.exec(out);
  if (!pages || !crop) throw new Error(`could not read page count or CropBox from pdfinfo output:\n${out}`);
  const [x0, y0, x1, y1] = crop.slice(1, 5).map(Number) as [number, number, number, number];
  return { pages: Number(pages[1]), cropBoxPt: { width: x1 - x0, height: y1 - y0 } };
}

export function checkPages(info: PdfInfo, expectedPages: number): PagesCheck {
  return { kind: "pages", pass: info.pages === expectedPages, pages: info.pages, expectedPages };
}

export function checkSize(info: PdfInfo, expectedSize: CssSize, tolerancePx = SIZE_TOLERANCE_PX): SizeCheck {
  const size = { width: info.cropBoxPt.width / PT_PER_CSS_PX, height: info.cropBoxPt.height / PT_PER_CSS_PX };
  const pass = Math.abs(size.width - expectedSize.width) <= tolerancePx && Math.abs(size.height - expectedSize.height) <= tolerancePx;
  return { kind: "size", pass, size, expectedSize, tolerancePx };
}

export function checkQpdf(pdfPath: string): QpdfCheck {
  const { status, stdout, stderr } = runTool("qpdf", ["--check", pdfPath]);
  const message = `${stdout}${stderr}`.trim();
  return { kind: "qpdf", pass: status === 0 && !/WARNING/i.test(message), status, message };
}

function readPdfString(raw: string, i: number): string | undefined {
  if (raw[i] === "<") {
    const end = raw.indexOf(">", i);
    const hex = raw.slice(i + 1, end).replace(/\s+/g, "");
    return Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex").toString("latin1");
  }
  if (raw[i] !== "(") return undefined;
  const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
  let out = "";
  let depth = 1;
  for (let j = i + 1; j < raw.length; j++) {
    const c = raw[j]!;
    if (c === "\\") {
      const next = raw[++j]!;
      const octal = /^[0-7]{1,3}/.exec(raw.slice(j, j + 3));
      if (octal) {
        out += String.fromCharCode(Number.parseInt(octal[0], 8));
        j += octal[0].length - 1;
      } else if (next !== "\n") out += escapes[next] ?? next;
      continue;
    }
    if (c === "(") depth++;
    if (c === ")" && --depth === 0) return out;
    out += c;
  }
  return undefined;
}

export function extractUriLinks(pdfPath: string): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "e2p-qdf-"));
  try {
    const qdf = path.join(dir, "out.qdf");
    const { status, stderr } = runTool("qpdf", ["--qdf", "--object-streams=disable", pdfPath, qdf]);
    // qpdf exits with 3 when it only warned, and it still writes the output
    if (status !== 0 && status !== 3) throw new Error(`qpdf --qdf failed with ${status}: ${stderr.trim()}`);
    const raw = readFileSync(qdf, "latin1");
    const links = new Set<string>();
    for (const m of raw.matchAll(/\/URI\s*/g)) {
      const uri = readPdfString(raw, m.index + m[0].length);
      if (uri !== undefined) links.add(uri);
    }
    return [...links].sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function checkLinks(found: readonly string[], expectedLinks: readonly string[]): LinksCheck {
  const got = new Set(found);
  const want = new Set(expectedLinks);
  const missing = [...want].filter((u) => !got.has(u)).sort();
  const unexpected = [...got].filter((u) => !want.has(u)).sort();
  return { kind: "links", pass: missing.length === 0 && unexpected.length === 0, missing, unexpected };
}

export function judge(pdfPath: string, fixture: Pick<Fixture, "fuzzy" | "expect">, golden: Golden): Verdict {
  const { expected } = golden;
  const info = readPdfInfo(pdfPath);
  const dir = mkdtempSync(path.join(tmpdir(), "e2p-judge-"));
  let visual: VisualCheck;
  try {
    const page = rasterizeFirstPage(pdfPath, dir);
    visual = checkVisual(page, PNG.sync.read(readFileSync(golden.refPngPath)), expected, fixture.fuzzy);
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
  return { pass: checks.every((c) => c.pass), checks };
}

export function formatCheck(c: Check): string {
  const mark = c.pass ? "PASS" : "FAIL";
  const f = (n: number) => n.toFixed(4);
  switch (c.kind) {
    case "text":
      return `${mark} text    tokenCoverage ${f(c.tokenCoverage)} (min ${c.minTokenCoverage})${c.missingMust.length ? `, missing ${JSON.stringify(c.missingMust)}` : ""}`;
    case "visual":
      return `${mark} visual  overall ${f(c.overall)} (max ${c.maxOverall}), worst band ${f(c.worstBand)} (max ${c.maxWorstBand})`;
    case "pages":
      return `${mark} pages   ${c.pages} (expected ${c.expectedPages})`;
    case "links":
      return `${mark} links   missing ${JSON.stringify(c.missing)}, unexpected ${JSON.stringify(c.unexpected)}`;
    case "size":
      return `${mark} size    ${c.size.width.toFixed(1)}×${c.size.height.toFixed(1)} CSS px (expected ${c.expectedSize.width}×${c.expectedSize.height} ±${c.tolerancePx})`;
    case "qpdf":
      return `${mark} qpdf    status ${c.status}${c.pass ? "" : `: ${c.message.split("\n").slice(0, 3).join(" / ")}`}`;
  }
}
