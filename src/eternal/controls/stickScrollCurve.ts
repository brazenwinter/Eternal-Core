// Core 2.4.0: the pure part of the shared stick scroll (./useStickScroll.ts has the hooks and the whole story). No imports, so
// node's tests load it as it is.

/** Below this the stick is at rest. */
export const STICK_SCROLL_DEAD_ZONE = 0.15;
/** rem a second: just past the dead zone, and at full tilt. */
export const STICK_SCROLL_SLOW = 25;
export const STICK_SCROLL_FULL = 200;
/** Held past FULL_TILT for FAST_AFTER_MS, the speed climbs to FASTEST over FAST_RAMP_MS. */
export const STICK_SCROLL_FASTEST = 300;
export const STICK_SCROLL_FULL_TILT = 0.9;
export const STICK_SCROLL_FAST_AFTER_MS = 600;
export const STICK_SCROLL_FAST_RAMP_MS = 500;
/** A frame longer than this (a hitch) moves no further than this, so a stall never jumps the page. */
const MAX_FRAME_S = 0.05;

/** Pure: the scroll speed in rem a second for a stick tilt (-1..1, + is down), signed. `fullHeldMs`: how long the stick
 *  has been past STICK_SCROLL_FULL_TILT without a break. */
export function stickScrollSpeed(tilt: number, fullHeldMs = 0): number {
  const amount = Math.min(1, Math.abs(tilt));
  if (!Number.isFinite(amount) || amount <= STICK_SCROLL_DEAD_ZONE) return 0;
  const s = (amount - STICK_SCROLL_DEAD_ZONE) / (1 - STICK_SCROLL_DEAD_ZONE);
  let speed = STICK_SCROLL_SLOW + (STICK_SCROLL_FULL - STICK_SCROLL_SLOW) * s * s;
  if (amount > STICK_SCROLL_FULL_TILT && fullHeldMs > STICK_SCROLL_FAST_AFTER_MS) {
    const ramp = Math.min(1, (fullHeldMs - STICK_SCROLL_FAST_AFTER_MS) / STICK_SCROLL_FAST_RAMP_MS);
    speed += (STICK_SCROLL_FASTEST - speed) * ramp;
  }
  return Math.sign(tilt) * speed;
}

/** Pure: the pixels to scroll this frame (fractional; the scroller keeps the remainder). */
export function stickScrollStep(tilt: number, seconds: number, rem: number, fullHeldMs = 0): number {
  const s = Math.min(MAX_FRAME_S, Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  return stickScrollSpeed(tilt, fullHeldMs) * s * (rem > 0 ? rem : 16);
}

/** A scroller with memory: the time spent at full tilt and the part of a pixel left over. `now` is for tests. */
export function createStickScroller(now: () => number = () => performance.now()) {
  let fullSince: number | undefined;
  let lastAt = -Infinity;
  let remainder = 0;
  let lastBox: HTMLElement | undefined;
  /** Scrolls `box` by one frame; answers the whole pixels it asked for (0 when the stick is at rest). */
  return (box: HTMLElement | null | undefined, tilt: number, seconds: number, rem?: number): number => {
    const t = now();
    // A gap in the frames (the stick went back to rest in between) starts over.
    if (t - lastAt > 150 || box !== lastBox) { fullSince = undefined; remainder = 0; }
    lastAt = t;
    lastBox = box ?? undefined;
    if (Math.abs(tilt) > STICK_SCROLL_FULL_TILT) fullSince ??= t; else fullSince = undefined;
    if (!box) return 0;
    const size = rem ?? (Number.parseFloat(getComputedStyle(box.ownerDocument.documentElement).fontSize) || 16);
    const exact = stickScrollStep(tilt, seconds, size, fullSince === undefined ? 0 : t - fullSince) + remainder;
    const whole = Math.trunc(exact);
    remainder = exact - whole;
    if (whole) box.scrollBy({ top: whole, behavior: "instant" });
    return whole;
  };
}
