export type Box = readonly [
  left: number,
  top: number,
  right: number,
  bottom: number,
];

export interface CssSize {
  readonly width: number;
  readonly height: number;
}

export interface CssRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScreenChar {
  readonly char: string;
  readonly box: Box;
}

export interface ScreenEvidence {
  readonly size: CssSize;
  readonly chars: readonly ScreenChar[];
  readonly links: readonly string[];
  readonly mustContain: readonly string[];
  readonly ignoreRects: readonly CssRect[];
  readonly screenshot: Uint8Array;
}

export interface PdfWord {
  readonly text: string;
  readonly box: Box;
}

export interface QpdfStatus {
  readonly status: number;
  readonly message: string;
}

export interface PdfEvidence {
  readonly qpdf: QpdfStatus;
  readonly pages: number;
  readonly pageSize: CssSize;
  readonly words: readonly PdfWord[];
  readonly links: readonly string[];
  readonly raster: Uint8Array;
}

export interface Evidence {
  readonly screen: ScreenEvidence;
  readonly pdf: PdfEvidence;
}
