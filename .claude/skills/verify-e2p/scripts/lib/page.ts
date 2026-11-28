import type { Locator, Page } from "playwright-core";

import { DEVICE_SCALE_FACTOR } from "../../../../../test/oracle/visual.ts";

const CSS_PX_PER_INCH = 96;
const READY_TIMEOUT_MS = 15_000;

export const RASTER_DPI = DEVICE_SCALE_FACTOR * CSS_PX_PER_INCH;
export const TARGET_SELECTOR = "[data-e2p-target]";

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

const markTarget = async (page: Page, markSelector: string) => {
  await page.locator(markSelector).first().waitFor();
  await page.evaluate((sel) => {
    const target = document.querySelector(sel);

    for (const marked of document.querySelectorAll<HTMLElement>(
      "[data-e2p-target]"
    )) {
      if (marked !== target) {
        delete marked.dataset.e2pTarget;
      }
    }

    target?.toggleAttribute("data-e2p-target", true);
  }, markSelector);
};

export const openTarget = async (
  page: Page,
  url: string,
  markSelector?: string
) => {
  await page.goto(url, { waitUntil: "load" });

  if (markSelector !== undefined && markSelector !== "") {
    await markTarget(page, markSelector);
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
    { timeout: READY_TIMEOUT_MS }
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await nextFrames(page);

  return target;
};
