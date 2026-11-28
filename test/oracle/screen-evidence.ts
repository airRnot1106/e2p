import type { BrowserContext, Frame, Locator, Page } from "@playwright/test";

import type { Box, CssRect, ScreenChar, ScreenEvidence } from "./evidence.ts";
import { nextFrames, openTarget, TARGET_SELECTOR } from "./page.ts";

declare global {
  interface Window {
    e2pShadowRoots?: WeakMap<Element, ShadowRoot>;
  }
}

const recordShadowRoots = () => {
  const roots = new WeakMap<Element, ShadowRoot>();
  // oxlint-disable-next-line typescript/unbound-method -- the wrapper calls it with the element as this
  const attach = Element.prototype.attachShadow;

  window.e2pShadowRoots = roots;
  // oxlint-disable-next-line no-extend-native -- closed shadow roots are reachable only through the call that creates them
  Element.prototype.attachShadow = function attachShadow(
    this: Element,
    init: ShadowRootInit
  ) {
    const root = attach.call(this, init);

    roots.set(this, root);

    return root;
  };
};

declare const closedShadowRootsRecorded: unique symbol;

export type ShadowRecordingContext = BrowserContext & {
  readonly [closedShadowRootsRecorded]: true;
};

const shadowRecordingContexts = new WeakSet<BrowserContext>();

const isShadowRecording = (
  context: BrowserContext
): context is ShadowRecordingContext => shadowRecordingContexts.has(context);

export const recordClosedShadowRoots = async (context: BrowserContext) => {
  await context.addInitScript(recordShadowRoots);
  shadowRecordingContexts.add(context);

  if (!isShadowRecording(context)) {
    throw new Error("the context did not record closed shadow roots");
  }

  return context;
};

interface CollectArgs {
  readonly originX: number;
  readonly originY: number;
  readonly clip: Box;
}

// WARNING: Playwright serializes this function into the page, so it must not close over anything
const collectVisibleChars = (
  root: Element,
  { originX, originY, clip }: CollectArgs
) => {
  const shadowRoots = window.e2pShadowRoots;
  const out: { char: string; box: [number, number, number, number] }[] = [];
  const range = document.createRange();

  const clipFor = (el: Element) => {
    let [x0, y0, x1, y1] = clip;

    let e: Element | null = el;

    while (e) {
      const cs = getComputedStyle(e);

      if (Number(cs.opacity) === 0) {
        return null;
      }

      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
        const r = e.getBoundingClientRect();
        const left = r.left + e.clientLeft - originX;
        const top = r.top + e.clientTop - originY;

        x0 = Math.max(x0, left);
        y0 = Math.max(y0, top);
        x1 = Math.min(x1, left + e.clientWidth);
        y1 = Math.min(y1, top + e.clientHeight);
      }

      if (e === root) {
        break;
      }

      const rootNode = e.getRootNode();

      e =
        e.parentElement ??
        (rootNode instanceof ShadowRoot ? rootNode.host : null);
    }

    return [x0, y0, x1, y1] as const;
  };

  const collectText = (node: Text) => {
    const parent = node.parentElement;

    if (!parent) {
      return;
    }

    const cs = getComputedStyle(parent);

    if (cs.visibility !== "visible") {
      return;
    }

    const s = node.data;

    let parentClip:
      | readonly [number, number, number, number]
      | null
      | undefined;

    for (let i = 0; i < s.length;) {
      const len = (s.codePointAt(i) ?? 0) > 0xff_ff ? 2 : 1;
      const ch = s.slice(i, i + len);

      if (ch.trim() !== "") {
        range.setStart(node, i);
        range.setEnd(node, i + len);

        const r = [...range.getClientRects()].find(
          (rect) => rect.width > 0 && rect.height > 0
        );

        if (r) {
          const box: [number, number, number, number] = [
            r.left - originX,
            r.top - originY,
            r.right - originX,
            r.bottom - originY,
          ];

          parentClip ??= clipFor(parent);

          if (!parentClip) {
            return;
          }

          const cx = (box[0] + box[2]) / 2;
          const cy = (box[1] + box[3]) / 2;

          if (
            cx >= parentClip[0] &&
            cx <= parentClip[2] &&
            cy >= parentClip[1] &&
            cy <= parentClip[3]
          ) {
            for (const n of ch.normalize("NFKC")) {
              if (n.trim() !== "") {
                out.push({ char: n, box });
              }
            }
          }
        }
      }

      i += len;
    }
  };

  const visit = (n: Node, slotted: boolean) => {
    if (n instanceof Text) {
      if (!slotted || n.assignedSlot) {
        collectText(n);
      }

      return;
    }

    if (!(n instanceof Element) && !(n instanceof DocumentFragment)) {
      return;
    }

    if (
      n instanceof Element &&
      ["script", "style", "iframe"].includes(n.localName)
    ) {
      return;
    }

    const shadow =
      n instanceof Element ? (n.shadowRoot ?? shadowRoots?.get(n)) : undefined;

    if (shadow) {
      visit(shadow, false);

      for (const c of n.childNodes) {
        visit(c, true);
      }

      return;
    }

    for (const c of n.childNodes) {
      visit(c, false);
    }
  };

  visit(root, false);

  return out;
};

const hideFixedOutsideTarget = async (target: Locator) => {
  await target.evaluate((t) => {
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      if (el.contains(t) || t.contains(el)) {
        continue;
      }

      const { position } = getComputedStyle(el);

      if (position === "fixed" || position === "sticky") {
        el.style.setProperty("visibility", "hidden", "important");
      }
    }
  });
};

const readTargetFacts = (t: Element) => {
  const box = t.getBoundingClientRect();

  const ignoreRects = [...t.querySelectorAll("[data-e2p-ignore-visual]")].map(
    (el) => {
      const r = el.getBoundingClientRect();

      return {
        x: r.left - box.left,
        y: r.top - box.top,
        width: r.width,
        height: r.height,
      };
    }
  );

  const links: string[] = [];

  for (const a of t.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const isRenderedWebLink =
      a.getClientRects().length > 0 &&
      ["http:", "https:", "mailto:"].includes(a.protocol);

    // WARNING: a fragment of this same document becomes an internal destination in the PDF, not a URI
    const isSameDocumentFragment =
      a.hash !== "" && a.href.split("#")[0] === location.href.split("#")[0];

    if (isRenderedWebLink && !isSameDocumentFragment) {
      links.push(a.href);
    }
  }

  return {
    left: box.left,
    top: box.top,
    size: { width: box.width, height: box.height },
    links,
    ignoreRects,
    mustContain:
      t instanceof HTMLElement
        ? (t.dataset.e2pMust ?? "").split("|").filter(Boolean)
        : [],
  };
};

interface FrameWindow {
  readonly x: number;
  readonly y: number;
  readonly clip: Box;
}

const frameWindowInTarget = async (frame: Frame) => {
  const element = await frame.frameElement();

  try {
    return await element.evaluate((el, selector) => {
      const t = document.querySelector(selector);

      if (!(el instanceof Element) || t?.contains(el) !== true) {
        return null;
      }

      const tr = t.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);

      // oxlint-disable-next-line unicorn/prefer-number-coercion -- computed padding carries a px unit
      const padLeft = Number.parseFloat(cs.paddingLeft);

      // oxlint-disable-next-line unicorn/prefer-number-coercion -- computed padding carries a px unit
      const padTop = Number.parseFloat(cs.paddingTop);

      const x = r.left - tr.left + el.clientLeft + padLeft;
      const y = r.top - tr.top + el.clientTop + padTop;

      const window: FrameWindow = {
        x,
        y,
        clip: [
          Math.max(0, x),
          Math.max(0, y),
          Math.min(tr.width, x + el.clientWidth),
          Math.min(tr.height, y + el.clientHeight),
        ],
      };

      return window;
    }, TARGET_SELECTOR);
  } finally {
    await element.dispose();
  }
};

const collectFrameChars = async (frame: Frame) => {
  const window = await frameWindowInTarget(frame);

  if (!window) {
    return [];
  }

  const args: CollectArgs = {
    originX: -window.x,
    originY: -window.y,
    clip: window.clip,
  };

  return await frame.locator("body").evaluate(collectVisibleChars, args);
};

const takeEvidenceFromPage = async (
  page: Page,
  url: string,
  markSelector?: string
) => {
  const target = await openTarget(page, url, markSelector);

  await hideFixedOutsideTarget(target);
  await nextFrames(page);

  const screenshot = await target.screenshot({
    animations: "disabled",
    caret: "hide",
    scale: "device",
  });

  const facts = await target.evaluate(readTargetFacts);

  const ownArgs: CollectArgs = {
    originX: facts.left,
    originY: facts.top,
    clip: [0, 0, facts.size.width, facts.size.height],
  };

  const ownChars = await target.evaluate(collectVisibleChars, ownArgs);

  const frameChars = await Promise.all(
    page
      .frames()
      .filter((f) => f !== page.mainFrame())
      .map(collectFrameChars)
  );

  const chars: ScreenChar[] = [...ownChars, ...frameChars.flat()];
  const ignoreRects: CssRect[] = facts.ignoreRects;

  const evidence: ScreenEvidence = {
    size: facts.size,
    chars,
    links: [...new Set(facts.links)].toSorted(),
    mustContain: facts.mustContain,
    ignoreRects,
    screenshot: new Uint8Array(screenshot),
  };

  return evidence;
};

export const takeScreenEvidence = async (
  context: ShadowRecordingContext,
  url: string,
  markSelector?: string
) => {
  const page = await context.newPage();

  try {
    return await takeEvidenceFromPage(page, url, markSelector);
  } finally {
    await page.close();
  }
};
