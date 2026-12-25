import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef } from "pdf-lib";
import type { PDFDocument } from "pdf-lib";

const DESTINATION_TOP_INDEX = 3;

const enlargedPages = (doc: PDFDocument, factor: number) => {
  const raisedBy = new Map<PDFRef, number>();

  for (const page of doc.getPages()) {
    const printedHeight = page.getHeight();

    page.scale(factor, factor);
    raisedBy.set(page.ref, page.getHeight() - printedHeight);
  }

  return raisedBy;
};

// WARNING: Chrome writes a same-document link's destination as the printed page height minus the unscaled offset from the top, so the destination moves up by the height the page gains and is not multiplied
const raiseDestination = (
  destination: PDFArray,
  raisedBy: ReadonlyMap<PDFRef, number>
) => {
  const [page, fit] = destination.asArray();
  const top = destination.asArray()[DESTINATION_TOP_INDEX];

  if (
    !(page instanceof PDFRef) ||
    fit !== PDFName.of("XYZ") ||
    !(top instanceof PDFNumber)
  ) {
    return;
  }

  destination.set(
    DESTINATION_TOP_INDEX,
    PDFNumber.of(top.asNumber() + (raisedBy.get(page) ?? 0))
  );
};

export const enlargePages = (doc: PDFDocument, factor: number) => {
  const raisedBy = enlargedPages(doc, factor);
  const destinations = doc.catalog.lookupMaybe(PDFName.of("Dests"), PDFDict);

  for (const [, value] of destinations?.entries() ?? []) {
    const destination = doc.context.lookup(value);

    if (destination instanceof PDFArray) {
      raiseDestination(destination, raisedBy);
    }
  }
};
