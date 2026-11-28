import type { CaptureOptions, DomChange } from "./capture.ts";
import { fixtureName } from "./fixture-catalog.ts";
import type { FixtureName } from "./fixture-catalog.ts";
import {
  appendBlankPage,
  breakCrossReference,
  extendPage,
  prependToContent,
} from "./pdf-transforms.ts";
import type { ClauseId } from "./policy.ts";

export type ReferenceImageOracleCheck =
  | "text"
  | "visual"
  | "pages"
  | "links"
  | "size"
  | "qpdf";

export const REFERENCE_IMAGE_ORACLE_CHECK_CLAUSES: Readonly<
  Record<ReferenceImageOracleCheck, readonly ClauseId[]>
> = {
  text: ["text-selectable"],
  visual: ["words-in-place", "graphics-match"],
  pages: ["single-page-fit"],
  size: ["single-page-fit"],
  links: ["links-preserved"],
  qpdf: ["well-formed"],
};

export type RealisticMutationId =
  | "extra-page"
  | "text-missing"
  | "offset"
  | "print-css"
  | "links-missing"
  | "rasterized"
  | "shrink"
  | "fixed-bleed"
  | "float-crop";

export type IsolatingMutationId =
  | "broken-xref"
  | "raster-only"
  | "blank-page"
  | "white-margin"
  | "narrow-letters"
  | "no-backgrounds"
  | "blank-canvas";

export type MutationId = RealisticMutationId | IsolatingMutationId;

export type PdfTransform = (pdf: Uint8Array) => Promise<Uint8Array>;

interface MutationBase {
  readonly appliesTo: "all" | readonly FixtureName[];
  readonly options?: Partial<CaptureOptions>;
  readonly change?: DomChange;
  readonly transform?: PdfTransform;
}

export interface RealisticMutation extends MutationBase {
  readonly id: RealisticMutationId;
  readonly kind: "realistic";
  readonly caughtBy: ReferenceImageOracleCheck;
}

export interface IsolatingMutation extends MutationBase {
  readonly id: IsolatingMutationId;
  readonly kind: "isolating";
  readonly isolates: ClauseId;
}

export type Mutation = RealisticMutation | IsolatingMutation;

const only = (...names: string[]) => names.map((name) => fixtureName(name));

const WHITE_MARGIN_CSS_PX = 8;
const NARROW_LETTERS_PERCENT = 50;

export const FIXTURES_WITH_LINKS = only(
  "float-right",
  "grid-flex",
  "print-css"
);

const FIXTURES_WITHOUT_LINKS = only(
  "canvas",
  "dark",
  "fixed-header",
  "fixed-sticky",
  "iframe-cross",
  "lazy-img",
  "responsive",
  "shadow",
  "tall",
  "video"
);

const FIXTURES_WITHOUT_IMAGE_TEXT = only(
  "canvas",
  "dark",
  "fixed-header",
  "fixed-sticky",
  "float-right",
  "grid-flex",
  "iframe-cross",
  "print-css",
  "responsive",
  "shadow",
  "tall",
  "video"
);

export const REALISTIC_MUTATIONS: readonly RealisticMutation[] = [
  {
    id: "extra-page",
    kind: "realistic",
    appliesTo: "all",
    caughtBy: "pages",
    options: { paperHeightScale: 0.5, maxReprints: 0 },
  },
  {
    id: "text-missing",
    kind: "realistic",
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
    kind: "realistic",
    appliesTo: "all",
    caughtBy: "visual",
    options: { contentShiftPx: { x: 16, y: 16 } },
  },
  {
    id: "print-css",
    kind: "realistic",
    appliesTo: only("print-css"),
    caughtBy: "text",
    options: { media: "print" },
  },
  {
    id: "links-missing",
    kind: "realistic",
    appliesTo: FIXTURES_WITH_LINKS,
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
    kind: "realistic",
    appliesTo: "all",
    caughtBy: "text",
    options: { output: "raster" },
  },
  {
    id: "shrink",
    kind: "realistic",
    appliesTo: "all",
    caughtBy: "size",
    change: (t) => {
      t.style.zoom = "0.97";
    },
  },
  {
    id: "fixed-bleed",
    kind: "realistic",
    appliesTo: only("fixed-header"),
    caughtBy: "visual",
    options: { hideFixed: false },
  },
  {
    id: "float-crop",
    kind: "realistic",
    appliesTo: only("float-right"),
    caughtBy: "text",
    options: { cropX: "origin" },
  },
];

export const ISOLATING_MUTATIONS: readonly IsolatingMutation[] = [
  {
    id: "broken-xref",
    kind: "isolating",
    appliesTo: "all",
    isolates: "well-formed",
    transform: breakCrossReference,
  },
  {
    id: "raster-only",
    kind: "isolating",
    appliesTo: FIXTURES_WITHOUT_LINKS,
    isolates: "text-selectable",
    options: { output: "raster" },
  },
  {
    id: "blank-page",
    kind: "isolating",
    appliesTo: "all",
    isolates: "single-page-fit",
    transform: appendBlankPage,
  },
  {
    id: "white-margin",
    kind: "isolating",
    appliesTo: "all",
    isolates: "single-page-fit",
    transform: async (pdf) => await extendPage(pdf, WHITE_MARGIN_CSS_PX),
  },
  {
    id: "narrow-letters",
    kind: "isolating",
    appliesTo: FIXTURES_WITHOUT_IMAGE_TEXT,
    isolates: "words-in-place",
    transform: async (pdf) =>
      await prependToContent(pdf, `${NARROW_LETTERS_PERCENT} Tz\n`),
  },
  {
    id: "no-backgrounds",
    kind: "isolating",
    appliesTo: only("dark", "fixed-sticky", "grid-flex"),
    isolates: "graphics-match",
    options: { printBackground: false },
  },
  {
    id: "blank-canvas",
    kind: "isolating",
    appliesTo: only("canvas"),
    isolates: "graphics-match",
    change: (t) => {
      for (const canvas of t.querySelectorAll("canvas")) {
        canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      }
    },
  },
];

export const MUTATIONS: readonly Mutation[] = [
  ...REALISTIC_MUTATIONS,
  ...ISOLATING_MUTATIONS,
];

export type MutationKey = `${FixtureName}/${MutationId}`;

export const mutationsFor = (name: FixtureName) =>
  MUTATIONS.filter((m) => m.appliesTo === "all" || m.appliesTo.includes(name));
