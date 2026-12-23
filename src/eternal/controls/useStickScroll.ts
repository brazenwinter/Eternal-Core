// Core 2.4.0 (2.3.0 tour: Settings' right stick is "super slow"; Music's right stick isn't connected): the one scroll helper
// for every page. The right stick's up and down scroll the page's own scroll box while the focus stays where it is; the
// next D-pad press brings the focus back into view.
//
// The curve (causes-controllers §6): a dead zone of 0.15; then 25 + 175·s² rem a second, s being the tilt past the dead
// zone (0..1), so a light tilt reads slowly and full tilt moves at 200 rem/s; held past 90 % for 0.6 s it speeds up to
// 300 rem/s over the next 0.5 s. Full tilt crosses three screens at 1080p in about a second.
//
// Every step is instant (`scrollBy` with behavior "instant"), so a box with `scroll-behavior: smooth` in its CSS no longer
// starts a new smooth scroll every frame that barely moves; the part of a pixel a frame leaves over is kept for the next.
//
// Use:
//   const box = useRef<HTMLDivElement>(null);
//   useStickScroll(box, Layer.view, active);                         // a page that binds nothing else to the stick
//   useMeanings("screen", { scroll: stickScrollHandler(box), ... }); // or as the map's `scroll` meaning
// The pure parts live in ./stickScrollCurve.ts (what the tests check) and are exported from here too.
import { useMemo, useRef } from "react";
import { Layer, useRightStickScroll, type Result } from "../../input";
import { createStickScroller } from "./stickScrollCurve";

export { createStickScroller, stickScrollSpeed, stickScrollStep, STICK_SCROLL_DEAD_ZONE, STICK_SCROLL_FASTEST, STICK_SCROLL_FULL } from "./stickScrollCurve";

type Box = { current: HTMLElement | null | undefined } | (() => HTMLElement | null | undefined);
const boxOf = (box: Box) => typeof box === "function" ? box() : box.current;

/** For a screen's `scroll` meaning (useMeanings): `scroll: stickScrollHandler(box)`. Each call site gets its own memory
 *  (made once per box with useStickScrollHandler in a component, or kept in a module for a fixed box). */
export function stickScrollHandler(box: Box) {
  const scroller = createStickScroller();
  return (value: number, seconds?: number): Result => { scroller(boxOf(box), value, seconds ?? 1 / 60); return "silent"; };
}

/** The same, kept across renders. */
export function useStickScrollHandler(box: Box) {
  // The box is read on every frame, so a ref's later value (or a newer getter) counts.
  const latest = useRef(box);
  latest.current = box;
  return useMemo(() => stickScrollHandler(() => boxOf(latest.current)), []);
}

/** The right stick scrolls `box` while `active`. `priority`: the screen's layer (the stick goes to the screen in front). */
export function useStickScroll(box: Box, priority: number = Layer.view, active = true) {
  const handler = useStickScrollHandler(box);
  useRightStickScroll((value, seconds) => { handler(value, seconds); }, priority, active);
}
