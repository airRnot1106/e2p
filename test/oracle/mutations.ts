import type { CaptureOptions, DomChange } from "./capture.ts";
import { fixtureName } from "./fixture-catalog.ts";
import type { FixtureName } from "./fixture-catalog.ts";
import type { CheckKind } from "./judge.ts";

export type MutationId =
  | "extra-page"
  | "text-missing"
  | "offset"
  | "print-css"
  | "links-missing"
  | "rasterized"
  | "shrink"
  | "fixed-bleed"
  | "float-crop";

export interface Mutation {
  readonly id: MutationId;
  readonly appliesTo: "all" | readonly FixtureName[];
  readonly caughtBy: CheckKind;
  readonly options?: Partial<CaptureOptions>;
  readonly change?: DomChange;
}

const only = (...names: string[]) => names.map((name) => fixtureName(name));

export const MUTATIONS: readonly Mutation[] = [
  {
    id: "extra-page",
    appliesTo: "all",
    caughtBy: "pages",
    options: { paperHeightScale: 0.5, maxReprints: 0 },
  },
  {
    id: "text-missing",
    appliesTo: "all",
    caughtBy: "text",
    change: (t) => {
      const walker = document.createTreeWalker(t, NodeFilter.SHOW_ELEMENT);

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (
          node instanceof Element &&
          [...node.childNodes].some(
            (n) =>
              n.nodeType === Node.TEXT_NODE &&
              (n.textContent ?? "").trim() !== ""
          )
        ) {
          node.remove();

          return;
        }
      }

      throw new Error("no text-bearing element in the target");
    },
  },
  {
    id: "offset",
    appliesTo: "all",
    caughtBy: "visual",
    options: { contentShiftPx: { x: 16, y: 16 } },
  },
  {
    id: "print-css",
    appliesTo: only("print-css"),
    caughtBy: "text",
    options: { media: "print" },
  },
  {
    id: "links-missing",
    appliesTo: only("grid-flex", "print-css", "float-right"),
    caughtBy: "links",
    change: (t) => {
      for (const a of t.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        const cs = getComputedStyle(a);
        const span = document.createElement("span");
        span.className = a.className;
        span.style.cssText = a.style.cssText;
        span.style.color = cs.color;
        span.style.textDecoration = cs.textDecoration;
        span.append(...a.childNodes);
        a.replaceWith(span);
      }
    },
  },
  {
    id: "rasterized",
    appliesTo: "all",
    caughtBy: "text",
    options: { output: "raster" },
  },
  {
    id: "shrink",
    appliesTo: "all",
    caughtBy: "size",
    change: (t) => {
      t.style.zoom = "0.97";
    },
  },
  {
    id: "fixed-bleed",
    appliesTo: only("fixed-header"),
    caughtBy: "visual",
    options: { hideFixed: false },
  },
  {
    id: "float-crop",
    appliesTo: only("float-right"),
    caughtBy: "text",
    options: { cropX: "origin" },
  },
];

export type MutationKey = `${FixtureName}/${MutationId}`;

export const KNOWN_MISSES: ReadonlyMap<MutationKey, string> = new Map<
  MutationKey,
  string
>();

export const mutationsFor = (name: FixtureName) =>
  MUTATIONS.filter((m) => m.appliesTo === "all" || m.appliesTo.includes(name));
