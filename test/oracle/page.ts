import { type Browser, type BrowserContext, chromium, type Locator, type Page } from "@playwright/test";

export const VIEWPORT = { width: 1280, height: 900 } as const;
export const DEVICE_SCALE_FACTOR = 2;
const CSS_PX_PER_INCH = 96;
export const RASTER_DPI = DEVICE_SCALE_FACTOR * CSS_PX_PER_INCH;
export const TARGET_SELECTOR = "[data-e2p-target]";

export async function launchBrowser(): Promise<Browser> {
  return chromium.launch({ headless: true });
}

export async function newContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DEVICE_SCALE_FACTOR, colorScheme: "light" });
}

async function scrollThroughTarget(target: Locator): Promise<void> {
  await target.evaluate(async (t) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const top = t.getBoundingClientRect().top + scrollY;
    for (let y = top; y < top + t.getBoundingClientRect().height; y += innerHeight) {
      scrollTo(0, y);
      await frame();
    }
  });
}

export async function openTarget(page: Page, url: string, markSelector?: string): Promise<Locator> {
  await page.goto(url, { waitUntil: "load" });
  if (markSelector) {
    await page.locator(markSelector).first().waitFor();
    await page.evaluate((sel) => document.querySelector(sel)?.setAttribute("data-e2p-target", ""), markSelector);
  }
  const target = page.locator(TARGET_SELECTOR).first();
  await scrollThroughTarget(target);
  await target.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    (sel) => {
      const t = document.querySelector(sel);
      if (!t) return false;
      const imagesReady = [...t.querySelectorAll("img")].every((img) => img.complete && img.naturalWidth > 0);
      return imagesReady && !document.querySelector("[data-e2p-wait]");
    },
    TARGET_SELECTOR,
    { timeout: 15_000 },
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  return target;
}
