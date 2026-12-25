import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { enlargePages } from "../lib/background/enlarge";

const PRINTED_PT = [480, 60_000] as const;

const printedDoc = async (
  destinations: Record<string, readonly (string | number)[]>
) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([...PRINTED_PT]);
  const dests = doc.context.obj({});

  for (const [name, [fit, ...position]] of Object.entries(destinations)) {
    dests.set(
      PDFName.of(name),
      doc.context.obj([page.ref, PDFName.of(String(fit)), ...position])
    );
  }

  doc.catalog.set(PDFName.of("Dests"), dests);

  return doc;
};

const destination = (doc: PDFDocument, name: string) =>
  doc.catalog
    .lookup(PDFName.of("Dests"), PDFDict)
    .lookup(PDFName.of(name), PDFArray)
    .asArray()
    .slice(1)
    .map(String);

describe(enlargePages, () => {
  it("enlarges the page by the factor", async () => {
    const doc = await printedDoc({});

    enlargePages(doc, 2);

    expect(doc.getPage(0).getSize()).toStrictEqual({
      width: 960,
      height: 120_000,
    });
  });

  it("keeps a same-document link's destination at its distance from the top of the page", async () => {
    const doc = await printedDoc({ end: ["XYZ", 150, -41_250, 0] });

    enlargePages(doc, 2);

    expect(destination(doc, "end")).toStrictEqual([
      "/XYZ",
      "150",
      "18750",
      "0",
    ]);
  });

  it("leaves a destination that names no position on the page as it is", async () => {
    const doc = await printedDoc({ whole: ["Fit"] });

    enlargePages(doc, 2);

    expect(destination(doc, "whole")).toStrictEqual(["/Fit"]);
  });
});
