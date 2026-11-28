import { expect, test } from "./fixtures";

test("the service worker starts with the e2e build's manifest", async ({ serviceWorker }) => {
  expect(serviceWorker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/background\.js$/);
  const manifest = await serviceWorker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.host_permissions).toEqual(["http://localhost/*", "http://127.0.0.1/*"]);
  expect(manifest.permissions).toEqual(["activeTab", "scripting", "debugger", "downloads"]);
});
