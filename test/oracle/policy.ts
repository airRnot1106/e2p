import { CROP_PADDING_PX } from "../../lib/crop-padding.ts";
import type { Calibration } from "./calibration.ts";
import type {
  Evidence,
  PdfEvidence,
  PdfWord,
  ScreenEvidence,
} from "./evidence.ts";
import {
  compareBanded,
  cropPng,
  decodePng,
  DEVICE_SCALE_FACTOR,
  maskRects,
} from "./visual.ts";
import { matchWords, normalizeText } from "./word-match.ts";
import type { WordMatching } from "./word-match.ts";

export const CLAUSES = [
  {
    id: "well-formed",
    statement: "The file passes qpdf's structural check without warnings.",
  },
  {
    id: "text-selectable",
    statement:
      "Every character visible on screen inside the target can be extracted from the PDF, and so can every token the fixture marks as required.",
  },
  {
    id: "links-preserved",
    statement:
      "The PDF links to exactly the external URLs of the links visible in the target on screen.",
  },
  {
    id: "single-page-fit",
    statement:
      "The PDF has exactly one page, and the page is the size of the target on screen plus the padding the page is expected to carry around it.",
  },
  {
    id: "words-in-place",
    statement:
      "Each word in the PDF sits where the same characters sit on screen.",
  },
  {
    id: "graphics-match",
    statement:
      "With all text masked, the PDF looks like the screen: backgrounds, images, and canvas are there, and nothing from outside the target is.",
  },
] as const;

export type ClauseId = (typeof CLAUSES)[number]["id"];

export const CLAUSE_IDS: readonly ClauseId[] = CLAUSES.map((c) => c.id);

export interface ClauseVerdict {
  readonly id: ClauseId;
  readonly pass: boolean;
  readonly detail: string;
  readonly measured: Readonly<Record<string, number>>;
}

export interface PolicyVerdict {
  readonly pass: boolean;
  readonly clauses: readonly ClauseVerdict[];
}

export interface PagePadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const NO_PADDING: PagePadding = { top: 0, right: 0, bottom: 0, left: 0 };

export const extensionPagePadding = (
  targetWidth: number,
  paperWidth: number
) => {
  const room = Math.max(0, paperWidth - targetWidth);
  const left = Math.min(CROP_PADDING_PX.left, room);

  const padding: PagePadding = {
    top: CROP_PADDING_PX.top,
    right: Math.min(CROP_PADDING_PX.right, room - left),
    bottom: CROP_PADDING_PX.bottom,
    left,
  };

  return padding;
};

const QPDF_WARNING = /WARNING/iu;
const MISSING_SAMPLE_CHARS = 40;

const fmt = (n: number) => n.toFixed(2);

const judgeWellFormed = (pdf: PdfEvidence) => {
  const pass = pdf.qpdf.status === 0 && !QPDF_WARNING.test(pdf.qpdf.message);

  const verdict: ClauseVerdict = {
    id: "well-formed",
    pass,
    detail: pass
      ? "qpdf --check is clean"
      : `qpdf --check exited with ${pdf.qpdf.status}: ${pdf.qpdf.message.split("\n").slice(0, 3).join(" / ")}`,
    measured: { qpdfStatus: pdf.qpdf.status },
  };

  return verdict;
};

const judgeTextSelectable = (
  screen: ScreenEvidence,
  pdf: PdfEvidence,
  matching: WordMatching
) => {
  const missing = screen.chars.filter((_, i) => !matching.matchedChars.has(i));
  const pdfText = normalizeText(pdf.words.map((w) => w.text).join(""));

  const missingRequired = screen.mustContain.filter(
    (token) => !pdfText.includes(normalizeText(token))
  );

  const sample = missing
    .slice(0, MISSING_SAMPLE_CHARS)
    .map((c) => c.char)
    .join("");

  const problems = [
    ...(missing.length > 0
      ? [
          `${missing.length} of ${screen.chars.length} visible characters are not in the PDF, starting ${JSON.stringify(sample)}`,
        ]
      : []),
    ...(missingRequired.length > 0
      ? [`required tokens missing: ${JSON.stringify(missingRequired)}`]
      : []),
  ];

  const verdict: ClauseVerdict = {
    id: "text-selectable",
    pass: problems.length === 0,
    detail:
      problems.join("; ") ||
      `all ${screen.chars.length} visible characters are in the PDF`,
    measured: {
      screenChars: screen.chars.length,
      missingChars: missing.length,
      missingRequired: missingRequired.length,
    },
  };

  return verdict;
};

const judgeLinksPreserved = (screen: ScreenEvidence, pdf: PdfEvidence) => {
  const got = new Set(pdf.links);
  const want = new Set(screen.links);
  const missing = [...want].filter((u) => !got.has(u)).toSorted();
  const unexpected = [...got].filter((u) => !want.has(u)).toSorted();
  const pass = missing.length === 0 && unexpected.length === 0;

  const verdict: ClauseVerdict = {
    id: "links-preserved",
    pass,
    detail: pass
      ? `${want.size} external links`
      : `missing ${JSON.stringify(missing)}, unexpected ${JSON.stringify(unexpected)}`,
    measured: { missing: missing.length, unexpected: unexpected.length },
  };

  return verdict;
};

const judgeSinglePageFit = (
  screen: ScreenEvidence,
  pdf: PdfEvidence,
  calibration: Calibration,
  padding: PagePadding
) => {
  const width = screen.size.width + padding.left + padding.right;
  const height = screen.size.height + padding.top + padding.bottom;
  const widthError = Math.abs(pdf.pageSize.width - width);
  const heightError = Math.abs(pdf.pageSize.height - height);

  const pass =
    pdf.pages === 1 &&
    widthError <= calibration.pageSizePx &&
    heightError <= calibration.pageSizePx;

  const verdict: ClauseVerdict = {
    id: "single-page-fit",
    pass,
    detail: `${pdf.pages} page(s) of ${fmt(pdf.pageSize.width)}×${fmt(pdf.pageSize.height)} CSS px for a ${fmt(screen.size.width)}×${fmt(screen.size.height)} target, expected ${fmt(width)}×${fmt(height)} with padding ${padding.top}/${padding.right}/${padding.bottom}/${padding.left} (±${calibration.pageSizePx})`,
    measured: {
      pages: pdf.pages,
      sizeError: Math.max(widthError, heightError),
    },
  };

  return verdict;
};

const judgeWordsInPlace = (
  matching: WordMatching,
  calibration: Calibration
) => {
  const { min, max } = calibration.wordYBand;
  let maxXError = 0;
  let maxYExcess = 0;
  let minYRatio = Number.POSITIVE_INFINITY;
  let maxYRatio = Number.NEGATIVE_INFINITY;
  let worst = "";
  let worstScore = 0;

  for (const { word, screenBox } of matching.matches) {
    const xError = Math.max(
      Math.abs(word.box[0] - screenBox[0]),
      Math.abs(word.box[2] - screenBox[2])
    );

    const height = screenBox[3] - screenBox[1];
    const dy = (word.box[1] + word.box[3] - screenBox[1] - screenBox[3]) / 2;
    const yExcess = Math.max(0, min * height - dy, dy - max * height);

    maxXError = Math.max(maxXError, xError);
    maxYExcess = Math.max(maxYExcess, yExcess);
    minYRatio = Math.min(minYRatio, dy / height);
    maxYRatio = Math.max(maxYRatio, dy / height);

    const score = Math.max(
      xError / calibration.wordXPx,
      yExcess / calibration.wordYExcessPx
    );

    if (score > worstScore) {
      worstScore = score;
      worst = `${JSON.stringify(word.text)} off by x ${fmt(xError)}, y ${fmt(yExcess)}`;
    }
  }

  const pass =
    maxXError <= calibration.wordXPx && maxYExcess <= calibration.wordYExcessPx;

  const verdict: ClauseVerdict = {
    id: "words-in-place",
    pass,
    detail: `${matching.matches.length} words, max x error ${fmt(maxXError)} px (max ${calibration.wordXPx}), max y excess ${fmt(maxYExcess)} px (max ${calibration.wordYExcessPx})${worst ? `, worst ${worst}` : ""}`,
    measured: {
      words: matching.matches.length,
      maxXError,
      maxYExcess,
      minYRatio,
      maxYRatio,
    },
  };

  return verdict;
};

const withoutPadding = (raster: Uint8Array, padding: PagePadding) => {
  const png = decodePng(raster);

  if (padding === NO_PADDING) {
    return png;
  }

  const x = Math.round(padding.left * DEVICE_SCALE_FACTOR);
  const y = Math.round(padding.top * DEVICE_SCALE_FACTOR);

  return cropPng(
    png,
    x,
    y,
    Math.max(
      0,
      png.width - x - Math.round(padding.right * DEVICE_SCALE_FACTOR)
    ),
    Math.max(
      0,
      png.height - y - Math.round(padding.bottom * DEVICE_SCALE_FACTOR)
    )
  );
};

const judgeGraphicsMatch = (
  screen: ScreenEvidence,
  pdf: PdfEvidence,
  calibration: Calibration,
  padding: PagePadding
) => {
  const { overall, worstBand } = compareBanded(
    decodePng(screen.screenshot),
    withoutPadding(pdf.raster, padding),
    maskRects(
      screen.chars.map((c) => c.box),
      screen.ignoreRects,
      DEVICE_SCALE_FACTOR
    )
  );

  const verdict: ClauseVerdict = {
    id: "graphics-match",
    pass:
      overall <= calibration.graphicsOverall &&
      worstBand <= calibration.graphicsWorstBand,
    detail: `overall ${overall.toFixed(4)} (max ${calibration.graphicsOverall}), worst band ${worstBand.toFixed(4)} (max ${calibration.graphicsWorstBand})`,
    measured: { overall, worstBand },
  };

  return verdict;
};

const shiftWords = (words: readonly PdfWord[], padding: PagePadding) =>
  words.map(({ text, box }) => {
    const word: PdfWord = {
      text,
      box: [
        box[0] - padding.left,
        box[1] - padding.top,
        box[2] - padding.left,
        box[3] - padding.top,
      ],
    };

    return word;
  });

export const judgePolicy = (
  { screen, pdf }: Evidence,
  calibration: Calibration,
  padding: PagePadding = NO_PADDING
) => {
  const matching = matchWords(screen.chars, shiftWords(pdf.words, padding));

  const clauses: ClauseVerdict[] = [
    judgeWellFormed(pdf),
    judgeTextSelectable(screen, pdf, matching),
    judgeLinksPreserved(screen, pdf),
    judgeSinglePageFit(screen, pdf, calibration, padding),
    judgeWordsInPlace(matching, calibration),
    judgeGraphicsMatch(screen, pdf, calibration, padding),
  ];

  const verdict: PolicyVerdict = {
    pass: clauses.every((c) => c.pass),
    clauses,
  };

  return verdict;
};

export const failingClauses = (verdict: PolicyVerdict) =>
  verdict.clauses.filter((c) => !c.pass).map((c) => c.id);

export const formatClauseVerdict = (c: ClauseVerdict) =>
  `${c.pass ? "PASS" : "FAIL"} ${c.id.padEnd(16)} ${c.detail}`;

export const formatPolicyVerdict = (verdict: PolicyVerdict) =>
  verdict.clauses.map(formatClauseVerdict).join("\n");
