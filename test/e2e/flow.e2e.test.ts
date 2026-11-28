import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import path from "node:path";

import type { Page, Worker } from "@playwright/test";
import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
} from "pdf-lib";
import { z } from "zod";

import { CROP_PADDING_PX } from "../../lib/crop-padding";
import { expect, test } from "./extension.fixture";

const fixturesDir = path.resolve("test/e2e/fixtures");

const listeningAddressSchema = z.object({ port: z.number() });

let server: Server;
let origin: string;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const name = path.basename(
      new URL(request.url ?? "/", "http://fixtures.invalid").pathname
    );

    let body: Buffer;

    try {
      body = readFileSync(path.join(fixturesDir, name));
    } catch {
      response.writeHead(404).end();

      return;
    }

    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = listeningAddressSchema.parse(server.address());
  origin = `http://127.0.0.1:${port}`;
});

test.afterAll(async () => {
  server.close();
  await once(server, "close");
});

const openFixture = async (page: Page, name: string) => {
  const url = `${origin}/${name}`;
  await page.goto(url);
  await page.bringToFront();

  return url;
};

const startSession = async (serviceWorker: Worker, url: string) =>
  await serviceWorker.evaluate(async (tabUrl) => {
    const [tab] = await chrome.tabs.query({ url: tabUrl });

    if (tab?.id === undefined || !globalThis.e2pStartSession) {
      throw new Error(
        `no tab has ${tabUrl}, or the service worker exposes no e2pStartSession`
      );
    }

    return await globalThis.e2pStartSession(tab.id);
  }, url);

const waitForPickerOverlay = async (page: Page) =>
  await page.waitForFunction(
    () => document.querySelector("e2p-picker") !== null
  );

const downloadState = async (serviceWorker: Worker, downloadId: number) =>
  await serviceWorker.evaluate(async (id) => {
    const [item] = await chrome.downloads.search({ id });

    return item?.state;
  }, downloadId);

const savedFilePath = async (serviceWorker: Worker, downloadId: number) => {
  await expect
    .poll(async () => await downloadState(serviceWorker, downloadId))
    .toBe("complete");

  return await serviceWorker.evaluate(async (id) => {
    const [item] = await chrome.downloads.search({ id });

    return item?.filename ?? "";
  }, downloadId);
};

const downloadCount = async (serviceWorker: Worker) =>
  await serviceWorker.evaluate(async () => {
    const items = await chrome.downloads.search({});

    return items.length;
  });

const linkUris = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  const uris: string[] = [];

  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const annotation = doc.context.lookup(ref, PDFDict);
      const action = annotation.lookupMaybe(PDFName.of("A"), PDFDict);

      const uri = action?.lookupMaybe(
        PDFName.of("URI"),
        PDFString,
        PDFHexString
      );

      if (uri) {
        uris.push(uri.decodeText());
      }
    }
  }

  return uris;
};

const PT_PER_CSS_PX = 0.75;

const firstPageSize = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);

  return doc.getPage(0).getSize();
};

const pageCount = (file: string) => {
  const info = execFileSync("pdfinfo", [file], { encoding: "utf-8" });

  return Number(/^Pages:\s+(?<pages>\d+)$/mu.exec(info)?.groups?.pages);
};

const extractText = (file: string) =>
  execFileSync("pdftotext", [file, "-"], { encoding: "utf-8" }).replaceAll(
    /\s+/gu,
    ""
  );

const WORD_LEFT_EDGE = /xMin="(?<xMin>[\d.]+)"/gu;
const WORD_RIGHT_EDGE = /xMax="(?<xMax>[\d.]+)"/gu;
const PAGE_WIDTH = /<page width="(?<width>[\d.]+)"/u;

const wordEdges = (file: string) => {
  const html = execFileSync("pdftotext", ["-bbox", "-cropbox", file, "-"], {
    encoding: "utf-8",
  });

  const lefts = [...html.matchAll(WORD_LEFT_EDGE)].map((match) =>
    Number(match.groups?.xMin)
  );

  const rights = [...html.matchAll(WORD_RIGHT_EDGE)].map((match) =>
    Number(match.groups?.xMax)
  );

  return {
    pageWidth: Number(PAGE_WIDTH.exec(html)?.groups?.width),
    wordLeft: Math.min(...lefts),
    wordRight: Math.max(...rights),
  };
};

test("picking a card heading and moving up once saves the card as a one-page PDF", async ({
  context,
  serviceWorker,
}) => {
  const page = await context.newPage();
  const url = await openFixture(page, "grid-flex.html");

  const domBefore = await page.evaluate(
    () => document.documentElement.outerHTML
  );

  const card = await page.locator("section > div").first().boundingBox();
  const session = startSession(serviceWorker, url);
  await waitForPickerOverlay(page);

  const heading = page.getByText("カード 1", { exact: true });
  await heading.hover();
  await page.keyboard.press("ArrowUp");
  await heading.click();

  const result = await session;
  expect(result.kind).toBe("saved");

  if (result.kind !== "saved") {
    return;
  }

  const file = await savedFilePath(serviceWorker, result.downloadId);

  expect(readFileSync(file).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(pageCount(file)).toBe(1);

  const text = extractText(file);
  expect(text).toContain("カード1");
  expect(text).toContain("flex子要素");
  expect(text).toContain("リンク1");
  expect(text).not.toContain("カード2");
  expect(text).not.toContain("ヘッダー");

  expect(await linkUris(readFileSync(file))).toStrictEqual([
    "https://example.com/card/1",
  ]);

  const size = await firstPageSize(readFileSync(file));
  expect(size.width).toBeCloseTo(
    ((card?.width ?? 0) + CROP_PADDING_PX.left + CROP_PADDING_PX.right) *
      PT_PER_CSS_PX,
    0
  );
  expect(size.height).toBeCloseTo(
    ((card?.height ?? 0) + CROP_PADDING_PX.top + CROP_PADDING_PX.bottom) *
      PT_PER_CSS_PX,
    0
  );

  expect(await page.evaluate(() => document.documentElement.outerHTML)).toBe(
    domBefore
  );
});

test("Esc cancels the picker without a download and leaves the page as it was", async ({
  context,
  serviceWorker,
}) => {
  const page = await context.newPage();
  const url = await openFixture(page, "grid-flex.html");

  const domBefore = await page.evaluate(
    () => document.documentElement.outerHTML
  );

  const session = startSession(serviceWorker, url);
  await waitForPickerOverlay(page);

  await page.getByText("カード 2", { exact: true }).hover();
  await page.keyboard.press("Escape");

  expect(await session).toStrictEqual({ kind: "cancelled" });
  expect(await downloadCount(serviceWorker)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.outerHTML)).toBe(
    domBefore
  );
});

test("saving an element below the fold leaves the page and its scroll position as they were", async ({
  context,
  serviceWorker,
}) => {
  const page = await context.newPage();
  const url = await openFixture(page, "scrolled.html");
  const card = page.getByText("下のカード", { exact: true });
  await card.scrollIntoViewIfNeeded();

  const domBefore = await page.evaluate(
    () => document.documentElement.outerHTML
  );

  const scrollBefore = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
  expect(scrollBefore.y).toBeGreaterThan(0);

  const session = startSession(serviceWorker, url);
  await waitForPickerOverlay(page);

  await card.hover();
  await page.keyboard.press("ArrowUp");
  await card.click();

  const result = await session;
  expect(result.kind).toBe("saved");

  if (result.kind !== "saved") {
    return;
  }

  const file = await savedFilePath(serviceWorker, result.downloadId);
  expect(pageCount(file)).toBe(1);
  expect(extractText(file)).toContain("下のカード");

  expect(await page.evaluate(() => ({ x: scrollX, y: scrollY }))).toStrictEqual(
    scrollBefore
  );
  expect(await page.evaluate(() => document.documentElement.outerHTML)).toBe(
    domBefore
  );
});

test("saving an element inside a scrolled container leaves the container's scroll position as it was", async ({
  context,
  serviceWorker,
}) => {
  const page = await context.newPage();
  const url = await openFixture(page, "inner-scroll.html");
  const card = page.getByText("内側のカード", { exact: true });
  await card.scrollIntoViewIfNeeded();

  const mainScroll = async () =>
    await page.evaluate(() => {
      const main = document.querySelector("main");

      return { x: main?.scrollLeft, y: main?.scrollTop };
    });

  const scrollBefore = await mainScroll();
  expect(scrollBefore.y).toBeGreaterThan(0);

  const session = startSession(serviceWorker, url);
  await waitForPickerOverlay(page);

  await card.hover();
  await page.keyboard.press("ArrowUp");
  await card.click();

  const result = await session;
  expect(result.kind).toBe("saved");
  expect(await mainScroll()).toStrictEqual(scrollBefore);
});

test("saving an element as wide as the viewport keeps its right edge in the PDF", async ({
  context,
  serviceWorker,
}) => {
  const page = await context.newPage();
  const url = await openFixture(page, "full-bleed.html");
  const header = page.locator("header");
  const box = await header.boundingBox();

  const session = startSession(serviceWorker, url);
  await waitForPickerOverlay(page);

  await header.hover({ position: { x: 4, y: 4 } });
  await header.click({ position: { x: 4, y: 4 } });

  const result = await session;
  expect(result.kind).toBe("saved");

  if (result.kind !== "saved") {
    return;
  }

  const file = await savedFilePath(serviceWorker, result.downloadId);
  expect(extractText(file)).toContain("右端のテキスト");

  const size = await firstPageSize(readFileSync(file));
  expect(size.width).toBeCloseTo((box?.width ?? 0) * PT_PER_CSS_PX, 0);

  const { pageWidth, wordLeft, wordRight } = wordEdges(file);
  expect(wordLeft).toBeCloseTo(0, 0);
  expect(wordRight).toBeLessThanOrEqual(pageWidth);
});

test("picking a path inside an inline SVG icon saves the icon as a one-page PDF", async ({
  context,
  serviceWorker,
}) => {
  const page = await context.newPage();
  const url = await openFixture(page, "svg-icon.html");
  const session = startSession(serviceWorker, url);
  await waitForPickerOverlay(page);

  const icon = page.locator("svg path");
  await icon.hover();
  await icon.click();

  const result = await session;
  expect(result.kind).toBe("saved");

  if (result.kind !== "saved") {
    return;
  }

  const file = await savedFilePath(serviceWorker, result.downloadId);
  expect(pageCount(file)).toBe(1);
  expect(extractText(file)).not.toContain("アイコン付きカード");
});
