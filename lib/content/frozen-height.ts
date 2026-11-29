export interface BoxMetrics {
  readonly borderBoxHeight: number;
  readonly boxSizing: string;
  readonly paddingTop: number;
  readonly paddingBottom: number;
  readonly borderTop: number;
  readonly borderBottom: number;
}

/** The value to write into `height` so that the border box keeps the height it has on screen. */
export const frozenHeightPx = (box: BoxMetrics) => {
  if (box.boxSizing === "border-box") {
    return box.borderBoxHeight;
  }

  return Math.max(
    0,
    box.borderBoxHeight -
      box.paddingTop -
      box.paddingBottom -
      box.borderTop -
      box.borderBottom
  );
};
