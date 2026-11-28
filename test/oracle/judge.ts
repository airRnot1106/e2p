import type { Calibration } from "./calibration.ts";
import type { PdfEvidence, ScreenEvidence } from "./evidence.ts";
import { DEVICE_SCALE_FACTOR } from "./page.ts";
import { readPdfEvidence } from "./pdf-evidence.ts";
import { judgePolicy } from "./policy.ts";
import { compareBanded, decodePng, maskRects } from "./visual.ts";

export const judge = (
  pdfPath: string,
  screen: ScreenEvidence,
  calibration: Calibration
) => judgePolicy({ screen, pdf: readPdfEvidence(pdfPath) }, calibration);

export interface Equivalence {
  readonly equivalent: boolean;
  readonly differences: readonly string[];
  readonly maxWordBoxDelta: number;
  readonly graphics: { readonly overall: number; readonly worstBand: number };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

export const compareEvidence = (
  a: PdfEvidence,
  b: PdfEvidence,
  screen: ScreenEvidence,
  calibration: Calibration
) => {
  const differences: string[] = [];
  const wordsA = a.words.map((w) => w.text);
  const wordsB = b.words.map((w) => w.text);
  let maxWordBoxDelta = 0;

  if (sameList(wordsA, wordsB)) {
    for (const [i, w] of a.words.entries()) {
      const other = b.words[i]?.box ?? w.box;

      for (const [k, v] of w.box.entries()) {
        maxWordBoxDelta = Math.max(
          maxWordBoxDelta,
          Math.abs(v - (other[k] ?? v))
        );
      }
    }
  } else {
    differences.push(
      `words differ: ${wordsA.length} words against ${wordsB.length}`
    );
  }

  if (maxWordBoxDelta > calibration.wordXPx) {
    differences.push(`a word box moved by ${maxWordBoxDelta.toFixed(2)} px`);
  }

  if (a.pages !== b.pages) {
    differences.push(`${a.pages} pages against ${b.pages}`);
  }

  const sizeDelta = Math.max(
    Math.abs(a.pageSize.width - b.pageSize.width),
    Math.abs(a.pageSize.height - b.pageSize.height)
  );

  if (sizeDelta > calibration.pageSizePx) {
    differences.push(`page size differs by ${sizeDelta.toFixed(2)} px`);
  }

  if (!sameList(a.links, b.links)) {
    differences.push(
      `links differ: ${JSON.stringify(a.links)} against ${JSON.stringify(b.links)}`
    );
  }

  const graphics = compareBanded(
    decodePng(a.raster),
    decodePng(b.raster),
    maskRects(
      screen.chars.map((c) => c.box),
      screen.ignoreRects,
      DEVICE_SCALE_FACTOR
    )
  );

  if (
    graphics.overall > calibration.graphicsOverall ||
    graphics.worstBand > calibration.graphicsWorstBand
  ) {
    differences.push(
      `masked rasters differ: overall ${graphics.overall.toFixed(4)}, worst band ${graphics.worstBand.toFixed(4)}`
    );
  }

  const equivalence: Equivalence = {
    equivalent: differences.length === 0,
    differences,
    maxWordBoxDelta,
    graphics,
  };

  return equivalence;
};

export const compareCaptures = (
  pdfPathA: string,
  pdfPathB: string,
  screen: ScreenEvidence,
  calibration: Calibration
) =>
  compareEvidence(
    readPdfEvidence(pdfPathA),
    readPdfEvidence(pdfPathB),
    screen,
    calibration
  );
