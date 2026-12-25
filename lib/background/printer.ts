import { PDFDocument } from "pdf-lib";
import { browser } from "wxt/browser";
import type { Browser } from "wxt/browser";
import { z } from "zod";

import type { CaptureError, IsolatedLayout, TabId } from "../types";
import { cropToRect } from "./crop";
import { MAX_ELEMENT_HEIGHT_PX, paperFor } from "./paper";
import type { Paper } from "./paper";

const REPRINT_SLACK_PX = 300;
const MAX_REPRINTS = 2;
const PROTOCOL_VERSION = "1.3";

const printToPdfResultSchema = z.object({ data: z.string() });

export type PrintResult =
  | { readonly kind: "ok"; readonly dataUrl: string }
  | { readonly kind: "error"; readonly error: CaptureError };

type Debuggee = Browser.debugger.Debuggee;

const detachQuietly = async (target: Debuggee) => {
  try {
    await browser.debugger.detach(target);
  } catch (error) {
    console.error("e2p: detaching the debugger failed", error);
  }
};

const withDebugger = async (
  tabId: TabId,
  run: (target: Debuggee) => Promise<PrintResult>
) => {
  const target = { tabId };
  let detachedReason: string | undefined;

  const onDetach = (source: Debuggee, reason: string) => {
    if (source.tabId === tabId) {
      detachedReason = reason;
    }
  };

  browser.debugger.onDetach.addListener(onDetach);

  try {
    await browser.debugger.attach(target, PROTOCOL_VERSION);

    return await run(target);
  } catch (error) {
    if (detachedReason === undefined) {
      throw error;
    }

    return {
      kind: "error",
      error: { kind: "debugger-detached", reason: detachedReason },
    } satisfies PrintResult;
  } finally {
    browser.debugger.onDetach.removeListener(onDetach);

    if (detachedReason === undefined) {
      await detachQuietly(target);
    }
  }
};

const printOnce = async (target: Debuggee, paper: Paper) => {
  const { data } = printToPdfResultSchema.parse(
    await browser.debugger.sendCommand(target, "Page.printToPDF", {
      printBackground: true,
      paperWidth: paper.widthInches,
      paperHeight: paper.heightInches,
      scale: paper.scale,
      marginTop: 0,
      marginBottom: 0,
      marginLeft: 0,
      marginRight: 0,
      preferCSSPageSize: false,
    })
  );

  const doc = await PDFDocument.load(data);

  if (paper.scale !== 1) {
    for (const page of doc.getPages()) {
      page.scale(1 / paper.scale, 1 / paper.scale);
    }
  }

  return doc;
};

const printUntilOnePage = async (
  target: Debuggee,
  layout: IsolatedLayout,
  reprints: number
) => {
  const heightPx = layout.paperHeightPx + reprints * REPRINT_SLACK_PX;
  const paper = paperFor(layout.paperWidthPx, heightPx);

  if (paper === undefined) {
    return {
      kind: "error",
      error: {
        kind: "too-tall",
        heightPx,
        maxHeightPx: MAX_ELEMENT_HEIGHT_PX,
      },
    } satisfies PrintResult;
  }

  const doc = await printOnce(target, paper);

  const pages = doc.getPageCount();

  if (pages === 1) {
    cropToRect(doc, layout.crop);

    return {
      kind: "ok",
      dataUrl: await doc.saveAsBase64({ dataUri: true }),
    } satisfies PrintResult;
  }

  if (reprints >= MAX_REPRINTS) {
    return {
      kind: "error",
      error: { kind: "page-count-mismatch", pages },
    } satisfies PrintResult;
  }

  return await printUntilOnePage(target, layout, reprints + 1);
};

export const printElement = async (tabId: TabId, layout: IsolatedLayout) =>
  await withDebugger(tabId, async (target) => {
    await browser.debugger.sendCommand(target, "Emulation.setEmulatedMedia", {
      media: "screen",
    });

    return await printUntilOnePage(target, layout, 0);
  });
