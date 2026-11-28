import type { CssRect } from "../types";

export const PICKER_HINT =
  "Click to save · ↑ ↓ to change the selection · Esc or the toolbar button to cancel";

export const HINT_MARGIN_PX = 12;

export const HINT_CLEARANCE_PX = 48;

const POINTER_WEIGHT = 2;
const HIGHLIGHT_WEIGHT = 1;

export type HintCorner = "bottom-right" | "top-left";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

export interface HintPlacement {
  readonly pointer: Point | undefined;
  readonly highlight: CssRect | undefined;
  readonly viewport: Size;
  readonly hint: Size;
}

const hintRectAt = (corner: HintCorner, { viewport, hint }: HintPlacement) => {
  const atStart = corner === "top-left";

  const rect: CssRect = {
    x: atStart ? HINT_MARGIN_PX : viewport.width - HINT_MARGIN_PX - hint.width,
    y: atStart
      ? HINT_MARGIN_PX
      : viewport.height - HINT_MARGIN_PX - hint.height,
    width: hint.width,
    height: hint.height,
  };

  return rect;
};

const grow = (rect: CssRect, by: number) => {
  const grown: CssRect = {
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + by * 2,
    height: rect.height + by * 2,
  };

  return grown;
};

const overlaps = (a: CssRect, b: CssRect) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

const containsPoint = (rect: CssRect, { x, y }: Point) =>
  x >= rect.x &&
  x <= rect.x + rect.width &&
  y >= rect.y &&
  y <= rect.y + rect.height;

const conflictAt = (corner: HintCorner, placement: HintPlacement) => {
  const zone = grow(hintRectAt(corner, placement), HINT_CLEARANCE_PX);
  const { pointer, highlight } = placement;
  const pointerNear = pointer !== undefined && containsPoint(zone, pointer);
  const highlightNear = highlight !== undefined && overlaps(zone, highlight);

  return (
    (pointerNear ? POINTER_WEIGHT : 0) + (highlightNear ? HIGHLIGHT_WEIGHT : 0)
  );
};

export const hintCorner = (placement: HintPlacement) => {
  const corner: HintCorner =
    conflictAt("top-left", placement) < conflictAt("bottom-right", placement)
      ? "top-left"
      : "bottom-right";

  return corner;
};
