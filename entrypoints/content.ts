import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";

import { isolate, restore } from "../lib/content/isolate";
import { cancelPick, pick } from "../lib/content/picker";
import { uniqueSelector } from "../lib/content/selector";
import { toContentScriptSchema } from "../lib/types";
import type { ToContentScript, ToServiceWorker } from "../lib/types";

declare global {
  // oxlint-disable-next-line no-var -- a global declaration needs var to become a property of globalThis
  var e2pContentScriptLoaded: boolean | undefined;
}

const handle = async (message: ToContentScript) => {
  switch (message.type) {
    case "pick": {
      const outcome = await pick();

      return (
        outcome.kind === "picked"
          ? { type: "picked", selector: uniqueSelector(outcome.element) }
          : { type: "pick-cancelled" }
      ) satisfies ToServiceWorker;
    }

    case "cancel-pick": {
      cancelPick();

      return { type: "cancel-received" } satisfies ToServiceWorker;
    }

    case "isolate": {
      return await isolate(message.selector);
    }

    case "restore": {
      restore();

      return { type: "restored" } satisfies ToServiceWorker;
    }

    default: {
      throw new Error(`unhandled message ${JSON.stringify(message)}`);
    }
  }
};

const respond = async (
  message: ToContentScript,
  sendResponse: (
    reply: ToServiceWorker | { type: "error"; message: string }
  ) => void
) => {
  try {
    sendResponse(await handle(message));
  } catch (error) {
    restore();
    sendResponse({ type: "error", message: String(error) });
  }
};

export default defineContentScript({
  registration: "runtime",
  main() {
    if (globalThis.e2pContentScriptLoaded === true) {
      return;
    }

    globalThis.e2pContentScriptLoaded = true;

    browser.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
      const parsed = toContentScriptSchema.safeParse(raw);

      if (parsed.success) {
        void respond(parsed.data, sendResponse);
      }

      // oxlint-disable-next-line typescript/strict-void-return -- Chrome keeps the reply channel open only while the listener returns true
      return parsed.success;
    });
  },
});
