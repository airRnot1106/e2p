import type { Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { openTarget, TARGET_SELECTOR } from "./page.ts";

export type CaptureOptions = {
  readonly media: "screen" | "print";
  readonly hideFixed: boolean;
  readonly paperHeightScale: number;
  readonly maxReprints: number;
  readonly cropX: "element" | "origin";
  readonly contentShiftPx: { readonly x: number; readonly y: number };
  readonly output: "vector" | "raster";
};

export const DEFAULT_CAPTURE: CaptureOptions = {
  media: "screen",
  hideFixed: true,
  paperHeightScale: 1,
  maxReprints: 2,
  cropX: "element",
  contentShiftPx: { x: 0, y: 0 },
  output: "vector",
};

const REPRINT_SLACK_PX = 300;
const PT_PER_CSS_PX = 0.75;

type Layout = { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly bottom: number; readonly viewportWidth: number };

function isolate({ selector, media, hideFixed }: { selector: string; media: string; hideFixed: boolean }): void {
  const t = document.querySelector<HTMLElement>(selector);
  if (!t) throw new Error(`no element matches ${selector}`);
  const width = t.getBoundingClientRect().width;
  for (let el: HTMLElement | null = t; el && el !== document.documentElement; el = el.parentElement) {
    if (el !== t) el.setAttribute("data-e2p-anc", "");
    for (const sibling of el.parentElement?.children ?? []) {
      if (sibling === el) continue;
      if (!hideFixed && getComputedStyle(sibling).position === "fixed") continue;
      sibling.setAttribute("data-e2p-hide", "");
    }
  }
  const style = document.createElement("style");
  style.textContent = `@media ${media} {
    [data-e2p-hide] { display: none !important }
    html { height: auto !important }
    html, body, [data-e2p-anc] { margin: 0 !important; padding: 0 !important; border: 0 !important; min-height: 0 !important; height: auto !important; position: static !important; transform: none !important }
    ${selector} { margin: 0 !important; width: ${width}px !important; box-sizing: border-box !important; max-width: none !important; min-width: 0 !important }
  }`;
  document.head.append(style);
}

function alignTargetTop(selector: string): void {
  const t = document.querySelector<HTMLElement>(selector)!;
  const top = t.getBoundingClientRect().top + scrollY;
  // A first child's top margin collapses through the target and pushes its border box down
  if (top) t.style.setProperty("margin-top", `${-top}px`, "important");
}

function measure(selector: string): Layout {
  const t = document.querySelector<HTMLElement>(selector)!;
  const r = t.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, bottom: Math.ceil(r.bottom + scrollY), viewportWidth: innerWidth };
}

async function cropPdf(pdf: Uint8Array, layout: Layout, options: CaptureOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  const left = (options.cropX === "origin" ? 0 : layout.x) - options.contentShiftPx.x;
  const top = layout.y - options.contentShiftPx.y;
  for (const page of doc.getPages()) {
    const paperHeightPt = page.getMediaBox().height;
    const box = [left * PT_PER_CSS_PX, paperHeightPt - (top + layout.height) * PT_PER_CSS_PX, layout.width * PT_PER_CSS_PX, layout.height * PT_PER_CSS_PX] as const;
    page.setMediaBox(...box);
    page.setCropBox(...box);
  }
  return doc.save();
}

async function rasterPdf(page: Page, layout: Layout): Promise<Uint8Array> {
  const png = await page.locator(TARGET_SELECTOR).first().screenshot({ scale: "device" });
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(png);
  const w = layout.width * PT_PER_CSS_PX;
  const h = layout.height * PT_PER_CSS_PX;
  doc.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
  return doc.save();
}

// Playwright serializes it into the page, so it must not close over anything
export type DomChange = (target: HTMLElement) => void;

export async function capture(page: Page, url: string, options: CaptureOptions = DEFAULT_CAPTURE, change?: DomChange, markSelector?: string): Promise<Uint8Array> {
  await openTarget(page, url, markSelector);
  if (change) await page.locator(TARGET_SELECTOR).first().evaluate(change);
  await page.evaluate(isolate, { selector: TARGET_SELECTOR, media: options.media, hideFixed: options.hideFixed });
  await page.emulateMedia({ media: options.media });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.evaluate(alignTargetTop, TARGET_SELECTOR);
  const layout = await page.evaluate(measure, TARGET_SELECTOR);
  if (options.output === "raster") return rasterPdf(page, layout);
  let height = Math.ceil(layout.bottom * options.paperHeightScale);
  for (let attempt = 0; ; attempt++) {
    const pdf = await page.pdf({
      width: `${layout.viewportWidth}px`,
      height: `${height}px`,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      printBackground: true,
    });
    const pages = (await PDFDocument.load(pdf)).getPageCount();
    if (pages === 1 || attempt >= options.maxReprints) return cropPdf(pdf, layout, options);
    height += REPRINT_SLACK_PX;
  }
}
