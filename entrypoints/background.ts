import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";

import { startSession } from "../lib/background/session";
import { toTabId } from "../lib/types";

declare global {
  // oxlint-disable-next-line no-var -- a global declaration needs var to become a property of globalThis
  var e2pStartSession:
    | ((tabId: number) => ReturnType<typeof startSession>)
    | undefined;
}

export default defineBackground(() => {
  globalThis.e2pStartSession = async (tabId) =>
    await startSession(toTabId(tabId));

  browser.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) {
      return;
    }

    void startSession(toTabId(tab.id));
  });
});
