import { HINT_MARGIN_PX, PICKER_HINT, hintCorner } from "./hint";

const OVERLAY_CSS = `
:host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647 }
.box { position: fixed; box-sizing: border-box; border: 2px solid #1a73e8; background: rgb(26 115 232 / 0.15); pointer-events: none; display: none }
.hint { position: fixed; box-sizing: border-box; max-width: calc(100vw - ${HINT_MARGIN_PX * 2}px); padding: 6px 12px; font: 12px/1.4 system-ui, sans-serif; color: #fff; background: rgb(32 33 36 / 0.88); border-radius: 999px; box-shadow: 0 2px 8px rgb(0 0 0 / 0.3); pointer-events: none; user-select: none }
.hint[data-corner="bottom-right"] { right: ${HINT_MARGIN_PX}px; bottom: ${HINT_MARGIN_PX}px }
.hint[data-corner="top-left"] { left: ${HINT_MARGIN_PX}px; top: ${HINT_MARGIN_PX}px }
.label { position: fixed; padding: 2px 6px; font: 12px/1.4 system-ui, sans-serif; color: #fff; background: #1a73e8; border-radius: 3px; pointer-events: none; display: none; white-space: nowrap }
`;

const LABEL_OFFSET_PX = 22;

const BLOCKED_POINTER_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "dblclick",
  "auxclick",
  "contextmenu",
] as const;

export type PickOutcome =
  | { readonly kind: "picked"; readonly element: Element }
  | { readonly kind: "cancelled" };

let cancelActive: (() => void) | undefined;

const outermost = (element: Element) => {
  let found = element;

  for (
    let current: Element | null = element;
    current;
    current = current.parentElement
  ) {
    if (current instanceof SVGSVGElement) {
      found = current;
    }
  }

  return found;
};

const block = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

const labelFor = (element: Element) => {
  const id = element.id ? `#${element.id}` : "";

  const classes = [...element.classList]
    .slice(0, 2)
    .map((name) => `.${name}`)
    .join("");

  return `${element.localName}${id}${classes}`;
};

const createOverlay = () => {
  const host = document.createElement("e2p-picker");
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  const box = document.createElement("div");
  const label = document.createElement("div");
  const hint = document.createElement("div");
  let pointer: { x: number; y: number } | undefined;
  let highlight: DOMRect | undefined;
  style.textContent = OVERLAY_CSS;
  box.className = "box";
  label.className = "label";
  hint.className = "hint";
  hint.textContent = PICKER_HINT;
  hint.dataset.corner = "bottom-right";
  shadow.append(style, box, label, hint);
  document.documentElement.append(host);

  const placeHint = () => {
    const { width, height } = hint.getBoundingClientRect();

    hint.dataset.corner = hintCorner({
      pointer,
      highlight,
      viewport: { width: innerWidth, height: innerHeight },
      hint: { width, height },
    });
  };

  const track = (x: number, y: number) => {
    pointer = { x, y };
    placeHint();
  };

  const show = (element: Element | undefined) => {
    highlight = element?.getBoundingClientRect();
    placeHint();

    if (!element || !highlight) {
      box.style.display = "none";
      label.style.display = "none";

      return;
    }

    const rect = highlight;

    Object.assign(box.style, {
      display: "block",
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });

    label.textContent = labelFor(element);

    Object.assign(label.style, {
      display: "block",
      left: `${Math.max(rect.left, 0)}px`,
      top: `${Math.max(rect.top - LABEL_OFFSET_PX, 0)}px`,
    });
  };

  return { host, show, track };
};

export const pick = async () => {
  cancelActive?.();

  const overlay = createOverlay();
  const { promise, resolve } = Promise.withResolvers<PickOutcome>();
  const descended: Element[] = [];
  let hovered: Element | undefined;
  let selected: Element | undefined;

  const select = (element: Element | undefined) => {
    selected = element;
    overlay.show(element);
  };

  const rerender = () => {
    overlay.show(selected);
  };

  const onMove = (event: MouseEvent) => {
    const { target } = event;
    overlay.track(event.clientX, event.clientY);

    if (
      !(target instanceof Element) ||
      target === overlay.host ||
      target === hovered
    ) {
      return;
    }

    hovered = target;
    descended.length = 0;
    select(outermost(target));
  };

  const moveUp = () => {
    const parent = selected?.parentElement;

    if (selected && parent && parent !== document.documentElement) {
      descended.push(selected);
      select(parent);
    }
  };

  const moveDown = () => {
    const child = descended.pop() ?? selected?.firstElementChild ?? undefined;

    if (child && outermost(child) !== selected) {
      select(outermost(child));
    }
  };

  const onClick = (event: MouseEvent) => {
    block(event);

    const element =
      selected ??
      (event.target instanceof Element ? outermost(event.target) : undefined);

    if (element) {
      finish({ kind: "picked", element });
    }
  };

  const onKey = (event: KeyboardEvent) => {
    const action = keyActions.get(event.key);

    if (!action) {
      return;
    }

    block(event);
    action();
  };

  const listen = () => {
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", rerender, true);
    window.addEventListener("resize", rerender, true);

    for (const type of BLOCKED_POINTER_EVENTS) {
      window.addEventListener(type, block, true);
    }
  };

  const unlisten = () => {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", rerender, true);
    window.removeEventListener("resize", rerender, true);

    for (const type of BLOCKED_POINTER_EVENTS) {
      window.removeEventListener(type, block, true);
    }
  };

  const finish = (outcome: PickOutcome) => {
    unlisten();
    overlay.host.remove();
    cancelActive = undefined;
    resolve(outcome);
  };

  const keyActions = new Map([
    ["ArrowDown", moveDown],
    ["ArrowUp", moveUp],
    [
      "Escape",
      () => {
        finish({ kind: "cancelled" });
      },
    ],
  ]);

  listen();
  cancelActive = () => {
    finish({ kind: "cancelled" });
  };

  return await promise;
};

export const cancelPick = () => {
  cancelActive?.();
};
