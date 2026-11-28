import { expect, test } from "./extension.fixture";

const backgroundScriptUrl = /^chrome-extension:\/\/[a-p]{32}\/background\.js$/u;

test("the service worker starts with the e2e build's manifest", async ({
  serviceWorker,
}) => {
  expect(serviceWorker.url()).toMatch(backgroundScriptUrl);

  const manifest = await serviceWorker.evaluate(() =>
    chrome.runtime.getManifest()
  );

  expect(manifest.host_permissions).toStrictEqual([
    "http://localhost/*",
    "http://127.0.0.1/*",
  ]);
  expect(manifest.permissions).toStrictEqual([
    "activeTab",
    "scripting",
    "debugger",
    "downloads",
  ]);
});
