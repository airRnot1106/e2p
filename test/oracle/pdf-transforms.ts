import { PDFArray, PDFDocument, PDFName } from "pdf-lib";

import { PT_PER_CSS_PX } from "./pdf-evidence.ts";

const STARTXREF = /startxref\s+(?<offset>\d+)/u;
const XREF_SHIFT_BYTES = 7;

export const breakCrossReference = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  const bytes = Buffer.from(await doc.save({ useObjectStreams: false }));

  const broken = bytes
    .toString("latin1")
    .replace(
      STARTXREF,
      (_, offset: string) => `startxref\n${Number(offset) + XREF_SHIFT_BYTES}`
    );

  return new Uint8Array(Buffer.from(broken, "latin1"));
};

export const appendBlankPage = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  const { width, height } = doc.getPage(0).getCropBox();

  doc.addPage([width, height]);

  return await doc.save();
};

export const extendPage = async (pdf: Uint8Array, marginCssPx: number) => {
  const doc = await PDFDocument.load(pdf);
  const m = marginCssPx * PT_PER_CSS_PX;

  for (const page of doc.getPages()) {
    const { x, y, width, height } = page.getCropBox();
    const box = [x, y - m, width + m, height + m] as const;

    page.setMediaBox(...box);
    page.setCropBox(...box);
  }

  return await doc.save();
};

export const prependToContent = async (pdf: Uint8Array, operators: string) => {
  const doc = await PDFDocument.load(pdf);
  const contentsKey = PDFName.of("Contents");

  for (const page of doc.getPages()) {
    const prefix = doc.context.register(doc.context.stream(operators));
    const contents = page.node.get(contentsKey);
    const resolved = page.node.lookup(contentsKey);

    if (resolved instanceof PDFArray) {
      resolved.insert(0, prefix);
    } else if (contents === undefined) {
      page.node.set(contentsKey, prefix);
    } else {
      page.node.set(contentsKey, doc.context.obj([prefix, contents]));
    }
  }

  return await doc.save();
};
