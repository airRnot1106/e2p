import path from "node:path";

import { chromium, test as base } from "@playwright/test";
import type { BrowserContext, Worker } from "@playwright/test";

const extensionDir = path.resolve(".output/chrome-mv3-e2e");

export const test = base.extend<{
  context: BrowserContext;
  serviceWorker: Worker;
}>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
      ],
    });

    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    const [running] = context.serviceWorkers();
    await use(running ?? (await context.waitForEvent("serviceworker")));
  },
});

export const { expect } = test;
