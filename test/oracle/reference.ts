import type { Locator, Page } from "@playwright/test";
import type { TargetPixelRect, Expected } from "./golden.ts";
import { DEVICE_SCALE_FACTOR, openTarget, TARGET_SELECTOR } from "./page.ts";

export type Reference = { readonly png: Buffer; readonly expected: Expected };

type CdpNode = {
  readonly nodeId: number;
  readonly nodeType: number;
  readonly children?: readonly CdpNode[];
  readonly shadowRoots?: readonly CdpNode[];
  readonly contentDocument?: CdpNode;
};

function findNode(node: CdpNode, nodeId: number): CdpNode | undefined {
  if (node.nodeId === nodeId) return node;
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) {
    const found = findNode(child, nodeId);
    if (found) return found;
  }
  return undefined;
}

function elementIdsInTopDocument(node: CdpNode, out: number[] = []): number[] {
  if (node.nodeType === 1) out.push(node.nodeId);
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) elementIdsInTopDocument(child, out);
  return out;
}

async function platformFonts(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1, pierce: true })) as unknown as { root: CdpNode };
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: TARGET_SELECTOR });
    const target = findNode(root, nodeId);
    if (!target) throw new Error("target not found in the CDP DOM tree");
    const fonts = new Set<string>();
    for (const id of elementIdsInTopDocument(target)) {
      const { fonts: used } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId: id });
      for (const f of used) fonts.add(f.familyName);
    }
    return [...fonts].sort();
  } finally {
    await cdp.detach();
  }
}

async function hideFixedOutsideTarget(target: Locator): Promise<void> {
  await target.evaluate((t) => {
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      if (el.contains(t) || t.contains(el)) continue;
      const { position } = getComputedStyle(el);
      if (position === "fixed" || position === "sticky") el.style.setProperty("visibility", "hidden", "important");
    }
  });
}

export async function takeReference(page: Page, url: string, markSelector?: string): Promise<Reference> {
  const target = await openTarget(page, url, markSelector);
  await hideFixedOutsideTarget(target);
  const facts = await target.evaluate((t, dpr) => {
    const box = t.getBoundingClientRect();
    const ignoreRects = [...t.querySelectorAll("[data-e2p-ignore-visual]")].map((el) => {
      const r = el.getBoundingClientRect();
      const x = Math.floor((r.left - box.left) * dpr);
      const y = Math.floor((r.top - box.top) * dpr);
      return { x, y, width: Math.ceil((r.right - box.left) * dpr) - x, height: Math.ceil((r.bottom - box.top) * dpr) - y };
    });
    const links = [...t.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter((a) => a.getClientRects().length > 0 && ["http:", "https:", "mailto:"].includes(a.protocol))
      // A fragment of this same document becomes an internal destination in the PDF, not a URI
      .filter((a) => !(a.hash && a.href.split("#")[0] === location.href.split("#")[0]))
      .map((a) => a.href);
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      mustContain: (t.getAttribute("data-e2p-must") ?? "").split("|").filter(Boolean),
      links,
      ignoreRects,
      size: { width: round(box.width), height: round(box.height) },
    };
  }, DEVICE_SCALE_FACTOR);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const png = await target.screenshot({ animations: "disabled", caret: "hide", scale: "device" });
  const text = await target.innerText();
  const fonts = await platformFonts(page);
  const expected: Expected = {
    text,
    mustContain: facts.mustContain,
    links: [...new Set(facts.links)].sort(),
    ignoreRects: facts.ignoreRects satisfies TargetPixelRect[],
    size: facts.size,
    fonts,
  };
  return { png, expected };
}
