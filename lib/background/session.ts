import { browser } from "wxt/browser";

import { toServiceWorkerSchema } from "../types";
import type {
  CaptureError,
  CssSelector,
  TabId,
  ToContentScript,
} from "../types";
import { fileNameFor } from "./file-name";
import { printElement } from "./printer";
import { nextPhase } from "./session-phase";
import type { SessionEvent, SessionPhase } from "./session-phase";

const CONTENT_SCRIPT_FILE = "/content-scripts/content.js";

const RESTRICTED_URL_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "chrome-untrusted://",
  "devtools://",
  "edge://",
  "about:",
  "view-source:",
  "https://chromewebstore.google.com/",
  "https://chrome.google.com/webstore",
] as const;

export type SessionResult =
  | { readonly kind: "saved"; readonly downloadId: number }
  | { readonly kind: "cancelled" }
  | { readonly kind: "busy" }
  | { readonly kind: "error"; readonly error: CaptureError };

const phases = new Map<TabId, SessionPhase>();

const advance = (tabId: TabId, event: SessionEvent) => {
  const { phase, effect } = nextPhase(phases.get(tabId), event);

  if (phase === undefined) {
    phases.delete(tabId);
  } else {
    phases.set(tabId, phase);
  }

  return effect;
};

const send = async (tabId: TabId, message: ToContentScript) => {
  const raw: unknown = await browser.tabs.sendMessage(tabId, message);
  const reply = toServiceWorkerSchema.safeParse(raw);

  if (!reply.success) {
    throw new Error(
      `the content script answered ${message.type} with ${JSON.stringify(raw)}`
    );
  }

  return reply.data;
};

const restrictedUrl = (url: string | undefined) =>
  url !== undefined &&
  RESTRICTED_URL_PREFIXES.some((prefix) => url.startsWith(prefix));

const cancelPickQuietly = async (tabId: TabId) => {
  try {
    await send(tabId, { type: "cancel-pick" });
  } catch (error) {
    console.error("e2p: cancelling the picker failed", error);
  }
};

const restoreQuietly = async (tabId: TabId) => {
  try {
    await send(tabId, { type: "restore" });
  } catch (error) {
    console.error("e2p: restoring the page failed", error);
  }
};

const isolateAndPrint = async (tabId: TabId, selector: CssSelector) => {
  try {
    const isolated = await send(tabId, { type: "isolate", selector });

    if (isolated.type !== "isolated") {
      return {
        kind: "error",
        error: { kind: "target-gone", selector },
      } satisfies SessionResult;
    }

    return await printElement(tabId, isolated.layout);
  } finally {
    await restoreQuietly(tabId);
  }
};

const capture = async (tabId: TabId, title: string | undefined) => {
  advance(tabId, { type: "picker-opened" });

  const picked = await send(tabId, { type: "pick" });

  const effect = advance(tabId, {
    type: "pick-ended",
    picked: picked.type === "picked",
  });

  if (picked.type !== "picked" || effect !== "capture") {
    return { kind: "cancelled" } satisfies SessionResult;
  }

  const printed = await isolateAndPrint(tabId, picked.selector);

  if (printed.kind === "error") {
    return printed;
  }

  const downloadId = await browser.downloads.download({
    url: printed.dataUrl,
    filename: fileNameFor(title, new Date()),
  });

  return { kind: "saved", downloadId } satisfies SessionResult;
};

const report = async (tabId: TabId, result: SessionResult) => {
  if (result.kind !== "error") {
    return;
  }

  // WARNING: the extensions page shows a plain object as [object Object], so the error goes in as text
  console.error(
    `e2p: saving the element failed ${JSON.stringify(result.error)}`
  );

  try {
    await browser.action.setBadgeText({ tabId, text: "!" });
  } catch (error) {
    console.error("e2p: setting the badge failed", error);
  }
};

const run = async (tabId: TabId) => {
  await browser.action.setBadgeText({ tabId, text: "" });

  const tab = await browser.tabs.get(tabId);

  if (restrictedUrl(tab.url)) {
    return {
      kind: "error",
      error: { kind: "restricted-page", url: tab.url ?? "" },
    } satisfies SessionResult;
  }

  await browser.scripting.executeScript({
    target: { tabId },
    files: [CONTENT_SCRIPT_FILE],
  });

  return await capture(tabId, tab.title);
};

const runCatching = async (tabId: TabId) => {
  try {
    return await run(tabId);
  } catch (error) {
    return {
      kind: "error",
      error: { kind: "unexpected", message: String(error) },
    } satisfies SessionResult;
  }
};

const runSession = async (tabId: TabId) => {
  try {
    const result: SessionResult = await runCatching(tabId);
    await report(tabId, result);

    return result;
  } finally {
    advance(tabId, { type: "session-ended" });
  }
};

export const startSession = async (tabId: TabId) => {
  const effect = advance(tabId, { type: "toolbar-clicked" });

  if (effect === "start-session") {
    return await runSession(tabId);
  }

  if (effect === "cancel-pick") {
    await cancelPickQuietly(tabId);

    return { kind: "cancelled" } satisfies SessionResult;
  }

  return { kind: "busy" } satisfies SessionResult;
};
