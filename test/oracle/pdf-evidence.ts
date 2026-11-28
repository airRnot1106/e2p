import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CssSize, PdfEvidence, PdfWord, QpdfStatus } from "./evidence.ts";
import { RASTER_DPI } from "./page.ts";
import { runTool, runToolOrThrow } from "./tools.ts";

export const PT_PER_CSS_PX = 0.75;

const WHITESPACE = /\s+/gu;
const PAGES_LINE = /^Pages:\s+(?<pages>\d+)/mu;

const CROP_BOX_LINE =
  /^CropBox:\s+(?<x0>[-\d.]+)\s+(?<y0>[-\d.]+)\s+(?<x1>[-\d.]+)\s+(?<y1>[-\d.]+)/mu;

const OCTAL_ESCAPE = /^[0-7]{1,3}/u;
const URI_KEY = /\/URI\s*/gu;
const QPDF_STATUS_WARNINGS_ONLY = 3;

const WORD_ELEMENT =
  /<word xMin="(?<x0>[-\d.]+)" yMin="(?<y0>[-\d.]+)" xMax="(?<x1>[-\d.]+)" yMax="(?<y1>[-\d.]+)">(?<text>[^<]*)<\/word>/gu;

const HTML_ENTITY = /&(?:amp|lt|gt|quot|apos);/gu;

const HTML_ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&apos;", "'"],
]);

interface PdfInfo {
  readonly pages: number;
  readonly pageSize: CssSize;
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
    pageSize: {
      width: (Number(crop.x1) - Number(crop.x0)) / PT_PER_CSS_PX,
      height: (Number(crop.y1) - Number(crop.y0)) / PT_PER_CSS_PX,
    },
  };

  return info;
};

export const parseBboxWords = (html: string) =>
  [...html.matchAll(WORD_ELEMENT)].map(({ groups }) => {
    const word: PdfWord = {
      text: (groups?.text ?? "").replaceAll(
        HTML_ENTITY,
        (e) => HTML_ENTITIES.get(e) ?? e
      ),
      box: [
        Number(groups?.x0) / PT_PER_CSS_PX,
        Number(groups?.y0) / PT_PER_CSS_PX,
        Number(groups?.x1) / PT_PER_CSS_PX,
        Number(groups?.y1) / PT_PER_CSS_PX,
      ],
    };

    return word;
  });

export const readFirstPageWords = (pdfPath: string) =>
  parseBboxWords(
    runToolOrThrow("pdftotext", [
      "-enc",
      // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- pdftotext only knows the encoding name UTF-8
      "UTF-8",
      "-bbox",
      // WARNING: without -raw, pdftotext reorders words by its own layout analysis instead of the content stream order
      "-raw",
      "-cropbox",
      "-f",
      "1",
      "-l",
      "1",
      pdfPath,
      "-",
    ])
  );

export const rasterizeFirstPage = (pdfPath: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), "e2p-raster-"));

  try {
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

    return new Uint8Array(readFileSync(`${base}.png`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const readQpdfStatus = (pdfPath: string) => {
  const { status, stdout, stderr } = runTool("qpdf", ["--check", pdfPath]);
  const qpdf: QpdfStatus = { status, message: `${stdout}${stderr}`.trim() };

  return qpdf;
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

export const readPdfEvidence = (pdfPath: string) => {
  const info = readPdfInfo(pdfPath);

  const evidence: PdfEvidence = {
    qpdf: readQpdfStatus(pdfPath),
    pages: info.pages,
    pageSize: info.pageSize,
    words: readFirstPageWords(pdfPath),
    links: extractUriLinks(pdfPath),
    raster: rasterizeFirstPage(pdfPath),
  };

  return evidence;
};
