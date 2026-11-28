import { CROP_PADDING_PX } from "../crop-padding";
import type { CssSelector, ToServiceWorker } from "../types";

const HIDE = "data-e2p-hide";
const ANCESTOR = "data-e2p-ancestor";
const TARGET = "data-e2p-isolated";
const FRAME_TIMEOUT_MS = 100;

type Isolatable = HTMLElement | SVGSVGElement;

interface ScrollPosition {
  readonly scroller: Element | Window;
  readonly left: number;
  readonly top: number;
}

const scrolledAncestors = (target: Element) => {
  const positions: ScrollPosition[] = [
    { scroller: window, left: scrollX, top: scrollY },
  ];

  let element = target.parentElement;

  while (element) {
    if (element.scrollTop !== 0 || element.scrollLeft !== 0) {
      positions.push({
        scroller: element,
        left: element.scrollLeft,
        top: element.scrollTop,
      });
    }

    element = element.parentElement;
  }

  return positions;
};

interface Applied {
  readonly style: HTMLStyleElement;
  readonly scroll: readonly ScrollPosition[];
}

let applied: Applied | undefined;

const isolationCss = (width: string) => `@media screen {
  [${HIDE}] { display: none !important }
  html { height: auto !important }
  html, body, [${ANCESTOR}] { margin: 0 !important; padding: 0 !important; border: 0 !important; min-height: 0 !important; height: auto !important; position: static !important; transform: none !important }
  [${TARGET}] { margin: 0 !important; width: ${width} !important; max-width: none !important; min-width: 0 !important; translate: none !important }
}`;

const nextFrame = async () => {
  const { promise, resolve } = Promise.withResolvers<boolean>();

  requestAnimationFrame(() => {
    resolve(true);
  });
  setTimeout(() => {
    resolve(false);
  }, FRAME_TIMEOUT_MS);

  await promise;
};

const mark = (target: Isolatable) => {
  target.toggleAttribute(TARGET, true);

  for (
    let element: Element | null = target;
    element && element !== document.documentElement;
    element = element.parentElement
  ) {
    if (element !== target) {
      element.toggleAttribute(ANCESTOR, true);
    }

    for (const sibling of element.parentElement?.children ?? []) {
      if (sibling !== element) {
        sibling.toggleAttribute(HIDE, true);
      }
    }
  }
};

export const restore = () => {
  for (const name of [HIDE, ANCESTOR, TARGET]) {
    for (const element of document.querySelectorAll(`[${name}]`)) {
      element.removeAttribute(name);
    }
  }

  if (!applied) {
    return;
  }

  applied.style.remove();

  for (const { scroller, left, top } of applied.scroll) {
    scroller.scrollTo({ left, top, behavior: "instant" });
  }

  applied = undefined;
};

// WARNING: a first child's top margin collapses through the target and pushes its border box below the origin
const placeAtPadding = (target: Isolatable, style: HTMLStyleElement) => {
  const nudge = (property: string, px: number) => {
    style.append(
      `@media screen { [${TARGET}] { ${property}: ${px}px !important } }`
    );
  };

  const top = target.getBoundingClientRect().top + scrollY;

  if (top !== CROP_PADDING_PX.top) {
    nudge("margin-top", CROP_PADDING_PX.top - top);
  }

  const rect = target.getBoundingClientRect();
  const room = Math.max(0, innerWidth - rect.width);
  const shift = Math.min(CROP_PADDING_PX.left, room) - (rect.left + scrollX);

  if (shift === 0) {
    return;
  }

  nudge("translate", shift);

  // WARNING: translate does not move a non-replaced inline box, so such a target moves by its margin instead
  if (target.getBoundingClientRect().left === rect.left) {
    nudge("margin-left", shift);
  }
};

const paddedCrop = (rect: DOMRect) => {
  const left = Math.max(0, rect.left + scrollX - CROP_PADDING_PX.left);

  const right = Math.min(
    innerWidth,
    rect.right + scrollX + CROP_PADDING_PX.right
  );

  const top = rect.top + scrollY - CROP_PADDING_PX.top;

  return {
    x: left,
    y: top,
    width: right - left,
    height: rect.height + CROP_PADDING_PX.top + CROP_PADDING_PX.bottom,
  };
};

const isIsolatable = (element: Element | null): element is Isolatable =>
  (element instanceof HTMLElement || element instanceof SVGSVGElement) &&
  !element.parentElement?.closest("svg");

export const isolate = async (selector: CssSelector) => {
  restore();

  const target = document.querySelector(selector);

  if (!isIsolatable(target)) {
    return { type: "target-gone", selector } satisfies ToServiceWorker;
  }

  const { width } = getComputedStyle(target);
  const style = document.createElement("style");
  style.textContent = isolationCss(width);

  applied = {
    style,
    scroll: scrolledAncestors(target),
  };
  mark(target);
  (document.head ?? document.documentElement).append(style);

  await nextFrame();
  await nextFrame();
  placeAtPadding(target, style);

  const crop = paddedCrop(target.getBoundingClientRect());

  return {
    type: "isolated",
    layout: {
      paperWidthPx: innerWidth,
      paperHeightPx: Math.ceil(crop.y + crop.height),
      crop,
    },
  } satisfies ToServiceWorker;
};
