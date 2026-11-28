import type { PDFDocument } from "pdf-lib";

import type { CssRect } from "../types";

const PT_PER_CSS_PX = 0.75;

export const cropToRect = (doc: PDFDocument, rect: CssRect) => {
  for (const page of doc.getPages()) {
    const paperHeightPt = page.getMediaBox().height;

    const box = [
      rect.x * PT_PER_CSS_PX,
      paperHeightPt - (rect.y + rect.height) * PT_PER_CSS_PX,
      rect.width * PT_PER_CSS_PX,
      rect.height * PT_PER_CSS_PX,
    ] as const;

    page.setMediaBox(...box);
    page.setCropBox(...box);
  }
};
