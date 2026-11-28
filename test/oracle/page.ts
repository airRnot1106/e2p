import { chromium } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";

export const VIEWPORT = { width: 1280, height: 900 } as const;
export const DEVICE_SCALE_FACTOR = 2;
const CSS_PX_PER_INCH = 96;
export const RASTER_DPI = DEVICE_SCALE_FACTOR * CSS_PX_PER_INCH;
export const TARGET_SELECTOR = "[data-e2p-target]";

export const launchBrowser = async () =>
  await chromium.launch({ headless: true });

export const newContext = async (browser: Browser) =>
  await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE_FACTOR,
    colorScheme: "light",
  });

export const nextFrames = async (page: Page) => {
  await page.evaluate(async () => {
    const { promise, resolve } = Promise.withResolvers<number>();

    requestAnimationFrame(() => {
      requestAnimationFrame(resolve);
    });
    await promise;
  });
};

const scrollThroughTarget = async (target: Locator) => {
  await target.evaluate(async (t) => {
    const top = t.getBoundingClientRect().top + scrollY;

    const scrollFrom = async (y: number) => {
      if (y >= top + t.getBoundingClientRect().height) {
        return;
      }

      scrollTo(0, y);

      const { promise, resolve } = Promise.withResolvers<number>();

      requestAnimationFrame(() => {
        requestAnimationFrame(resolve);
      });
      await promise;
      await scrollFrom(y + innerHeight);
    };

    await scrollFrom(top);
  });
};

export const openTarget = async (
  page: Page,
  url: string,
  markSelector?: string
) => {
  await page.goto(url, { waitUntil: "load" });

  if (markSelector !== undefined && markSelector !== "") {
    await page.locator(markSelector).first().waitFor();
    await page.evaluate(
      (sel) =>
        document.querySelector(sel)?.toggleAttribute("data-e2p-target", true),
      markSelector
    );
  }

  const target = page.locator(TARGET_SELECTOR).first();

  await scrollThroughTarget(target);
  await target.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    (sel) => {
      const t = document.querySelector(sel);

      if (!t) {
        return false;
      }

      const imagesReady = [...t.querySelectorAll("img")].every(
        (img) => img.complete && img.naturalWidth > 0
      );

      return imagesReady && !document.querySelector("[data-e2p-wait]");
    },
    TARGET_SELECTOR,
    { timeout: 15_000 }
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await nextFrames(page);

  return target;
};
