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
  readonly target: Isolatable;
  readonly targetStyle: string | null;
  readonly scroll: readonly ScrollPosition[];
}

let applied: Applied | undefined;

const isolationCss = (width: string) => `@media screen {
  [${HIDE}] { display: none !important }
  html { height: auto !important }
  html, body, [${ANCESTOR}] { margin: 0 !important; padding: 0 !important; border: 0 !important; min-height: 0 !important; height: auto !important; position: static !important; transform: none !important }
  [${TARGET}] { margin: 0 !important; width: ${width} !important; max-width: none !important; min-width: 0 !important }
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

  if (applied.targetStyle === null) {
    applied.target.removeAttribute("style");
  } else {
    applied.target.setAttribute("style", applied.targetStyle);
  }

  for (const { scroller, left, top } of applied.scroll) {
    scroller.scrollTo({ left, top, behavior: "instant" });
  }

  applied = undefined;
};

// WARNING: a first child's top margin collapses through the target and pushes its border box below the origin
const alignTop = (target: Isolatable) => {
  const top = target.getBoundingClientRect().top + scrollY;

  if (top) {
    target.style.setProperty("margin-top", `${-top}px`, "important");
  }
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
    target,
    targetStyle: target.getAttribute("style"),
    scroll: scrolledAncestors(target),
  };
  mark(target);
  (document.head ?? document.documentElement).append(style);

  await nextFrame();
  await nextFrame();
  alignTop(target);

  const rect = target.getBoundingClientRect();

  const crop = {
    x: rect.left + scrollX,
    y: rect.top + scrollY,
    width: rect.width,
    height: rect.height,
  };

  return {
    type: "isolated",
    layout: {
      paperWidthPx: innerWidth,
      paperHeightPx: Math.ceil(crop.y + crop.height),
      crop,
    },
  } satisfies ToServiceWorker;
};
