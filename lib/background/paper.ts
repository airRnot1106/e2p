const CSS_PX_PER_INCH = 96;

// WARNING: Chrome fails Page.printToPDF with "Printing failed" for paper taller than 65535 pt, which is 87380 CSS px
const MAX_PAPER_HEIGHT_PX = 80_000;

// WARNING: Page.printToPDF rejects a scale below 0.1
const MIN_PRINT_SCALE = 0.1;

export const MAX_ELEMENT_HEIGHT_PX = MAX_PAPER_HEIGHT_PX / MIN_PRINT_SCALE;

export interface Paper {
  readonly scale: number;
  readonly widthInches: number;
  readonly heightInches: number;
}

export const paperFor = (widthPx: number, heightPx: number) => {
  const scale = Math.min(1, MAX_PAPER_HEIGHT_PX / heightPx);

  return scale < MIN_PRINT_SCALE
    ? undefined
    : ({
        scale,
        widthInches: (widthPx * scale) / CSS_PX_PER_INCH,
        heightInches: (heightPx * scale) / CSS_PX_PER_INCH,
      } satisfies Paper);
};
