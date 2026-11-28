import { PDFDocument } from "pdf-lib";
import type { PDFPage } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { cropToRect } from "../lib/background/crop";

const PAPER_PT = [960, 600] as const;

const printedDoc = async (pages: number) => {
  const doc = await PDFDocument.create();

  for (let i = 0; i < pages; i += 1) {
    doc.addPage([...PAPER_PT]);
  }

  return doc;
};

const boxes = (page: PDFPage) => {
  const media = page.getMediaBox();
  const crop = page.getCropBox();

  return {
    media: [media.x, media.y, media.width, media.height],
    crop: [crop.x, crop.y, crop.width, crop.height],
  };
};

describe(cropToRect, () => {
  it("sets the MediaBox and the CropBox to the rect in points, measured from the top of the paper", async () => {
    const doc = await printedDoc(1);

    cropToRect(doc, { x: 40, y: 100, width: 400, height: 200 });

    const expected = [30, 375, 300, 150];

    expect(boxes(doc.getPage(0))).toStrictEqual({
      media: expected,
      crop: expected,
    });
  });

  it("crops every page", async () => {
    const doc = await printedDoc(2);

    cropToRect(doc, { x: 0, y: 0, width: 100, height: 100 });

    expect(doc.getPages().map((page) => page.getSize())).toStrictEqual([
      { width: 75, height: 75 },
      { width: 75, height: 75 },
    ]);
  });

  it("keeps the crop after the document is saved and loaded again", async () => {
    const doc = await printedDoc(1);

    cropToRect(doc, { x: 8, y: 16, width: 200, height: 120 });

    const reloaded = await PDFDocument.load(await doc.save());

    expect(boxes(reloaded.getPage(0)).crop).toStrictEqual([6, 498, 150, 90]);
  });
});
