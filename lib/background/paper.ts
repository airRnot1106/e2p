const CSS_PX_PER_INCH = 96;

// WARNING: Chrome fails Page.printToPDF with "Printing failed" for paper taller than 65535 pt, which is 87380 CSS px
const MAX_PAPER_HEIGHT_PX = 80_000;

// WARNING: Page.printToPDF rejects a scale below 0.1
const MIN_PRINT_SCALE = 0.1;

export interface Paper {
  readonly scale: number;
  readonly widthInches: number;
  readonly heightInches: number;
}

// WARNING: Chrome rounds the paper width to whole points and to 1/300 inch and lays the page out on the rounded paper, so a scaled paper width that is not a multiple of 8 CSS px changes the layout width
const PAPER_WIDTH_STEP_PX = 8;

const fullSizePaper = (widthPx: number, heightPx: number) =>
  ({
    scale: 1,
    widthInches: widthPx / CSS_PX_PER_INCH,
    heightInches: heightPx / CSS_PX_PER_INCH,
  }) satisfies Paper;

const scaledPaper = (widthPx: number, heightPx: number, fit: number) => {
  const paperWidthPx =
    Math.floor((widthPx * fit) / PAPER_WIDTH_STEP_PX) * PAPER_WIDTH_STEP_PX;

  const scale = paperWidthPx / widthPx;

  return scale < MIN_PRINT_SCALE
    ? undefined
    : ({
        scale,
        widthInches: paperWidthPx / CSS_PX_PER_INCH,
        heightInches: (heightPx * scale) / CSS_PX_PER_INCH,
      } satisfies Paper);
};

export const paperFor = (widthPx: number, heightPx: number) =>
  heightPx <= MAX_PAPER_HEIGHT_PX
    ? fullSizePaper(widthPx, heightPx)
    : scaledPaper(widthPx, heightPx, MAX_PAPER_HEIGHT_PX / heightPx);
