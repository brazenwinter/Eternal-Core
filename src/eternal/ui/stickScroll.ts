// Core 2.3.0 (the control rules: "where nothing focused has pages, the right stick scrolls the page"): how far a page's own
// scroll box moves for the right stick's `scroll` meaning (useMeanings hands it the eased stick value, -1..1, and the frame's
// seconds). About 150 rem/s at full tilt; the focus stays where it is, and the next D-pad press brings it back into view.

/** Pure: the pixels to scroll this frame. */
export function stickScrollStep(value: number, seconds: number, rem: number): number {
  return value * Math.min(.05, Math.max(0, seconds)) * 150 * rem;
}

/** Scrolls `box` by one frame of the right stick. */
export function stickScroll(box: HTMLElement | null | undefined, value: number, seconds = 1 / 60) {
  if (!box) return;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const step = stickScrollStep(value, seconds, rem);
  if (step) box.scrollBy({ top: step, behavior: "instant" });
}
