// Core 2.3.0, Core 2.4.0: the right stick's `scroll` meaning for a page's own scroll box. Since 2.4.0 this is the shared
// helper's curve (src/eternal/controls/useStickScroll.ts): light tilt slow, full tilt fast, faster still if held.
import { createStickScroller } from "../controls/stickScrollCurve";

const scroller = createStickScroller();

/** Scrolls `box` by one frame of the right stick (`value`: the stick's tilt, -1..1). */
export function stickScroll(box: HTMLElement | null | undefined, value: number, seconds = 1 / 60) {
  scroller(box, value, seconds);
}
