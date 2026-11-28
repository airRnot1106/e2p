import type { Locator, Page } from "@playwright/test";

import type { TargetPixelRect, Expected } from "./golden.ts";
import { DEVICE_SCALE_FACTOR, openTarget, TARGET_SELECTOR } from "./page.ts";

export interface Reference {
  readonly png: Buffer;
  readonly expected: Expected;
}

interface CdpNode {
  readonly nodeId: number;
  readonly nodeType: number;
  readonly children?: readonly CdpNode[];
  readonly shadowRoots?: readonly CdpNode[];
  readonly contentDocument?: CdpNode;
}

const findNode: (node: CdpNode, nodeId: number) => CdpNode | undefined = (
  node,
  nodeId
) => {
  if (node.nodeId === nodeId) {
    return node;
  }

  const children = [
    ...(node.children ?? []),
    ...(node.shadowRoots ?? []),
    ...(node.contentDocument ? [node.contentDocument] : []),
  ];

  return children
    .values()
    .map((child) => findNode(child, nodeId))
    .find((found) => found !== undefined);
};

const elementIdsInTopDocument = (node: CdpNode, out: number[] = []) => {
  if (node.nodeType === 1) {
    out.push(node.nodeId);
  }

  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
    elementIdsInTopDocument(child, out);
  }

  return out;
};

const platformFonts = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);

  const collectFonts = async (ids: readonly number[], fonts: Set<string>) => {
    const [id, ...rest] = ids;

    if (id === undefined) {
      return fonts;
    }

    const { fonts: used } = await cdp.send("CSS.getPlatformFontsForNode", {
      nodeId: id,
    });

    for (const f of used) {
      fonts.add(f.familyName);
    }

    return await collectFonts(rest, fonts);
  };

  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");

    const { root } = await cdp.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    });

    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: TARGET_SELECTOR,
    });

    const target = findNode(root, nodeId);

    if (!target) {
      throw new Error("target not found in the CDP DOM tree");
    }

    const fonts = await collectFonts(
      elementIdsInTopDocument(target),
      new Set<string>()
    );

    return [...fonts].toSorted();
  } finally {
    await cdp.detach();
  }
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

export const takeReference = async (
  page: Page,
  url: string,
  markSelector?: string
) => {
  const target = await openTarget(page, url, markSelector);

  await hideFixedOutsideTarget(target);

  const facts = await target.evaluate((t, dpr) => {
    const box = t.getBoundingClientRect();

    const ignoreRects = [...t.querySelectorAll("[data-e2p-ignore-visual]")].map(
      (el) => {
        const r = el.getBoundingClientRect();
        const x = Math.floor((r.left - box.left) * dpr);
        const y = Math.floor((r.top - box.top) * dpr);

        return {
          x,
          y,
          width: Math.ceil((r.right - box.left) * dpr) - x,
          height: Math.ceil((r.bottom - box.top) * dpr) - y,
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
      mustContain: (t.dataset.e2pMust ?? "").split("|").filter(Boolean),
      links,
      ignoreRects,
      size: {
        width: Math.round(box.width * 100) / 100,
        height: Math.round(box.height * 100) / 100,
      },
    };
  }, DEVICE_SCALE_FACTOR);

  await page.evaluate(async () => {
    const { promise, resolve } = Promise.withResolvers<number>();

    requestAnimationFrame(() => {
      requestAnimationFrame(resolve);
    });
    await promise;
  });

  const png = await target.screenshot({
    animations: "disabled",
    caret: "hide",
    scale: "device",
  });

  // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- golden text is the rendered text that Locator.innerText returns
  const text = await target.innerText();
  const fonts = await platformFonts(page);

  const expected: Expected = {
    text,
    mustContain: facts.mustContain,
    links: [...new Set(facts.links)].toSorted(),
    ignoreRects: facts.ignoreRects satisfies TargetPixelRect[],
    size: facts.size,
    fonts,
  };

  return { png, expected } satisfies Reference;
};
