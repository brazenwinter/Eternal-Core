// Core 4.0.0 (his 3.5.0 tour 4; tour-causes-35: "probe in log reads the copy, not the clock"): the log line on what the top
// bar's clock shows after the drop closes (CoreActivities.tsx logClockLook) read the first `.topbar-clock` in the bar, and
// while the drop is drawn that is the drop's own copy of the clock (ClockHeader.tsx DropClockHead clones it inside
// `.core-drophead`), so the log described the copy fading with the box, not the clock he sees. Pure (no value imports),
// so clockProbe.test.mjs runs it.

/** What the probe needs of an element: `closest`, as the DOM has it. */
export type ClockLike = { closest(selector: string): unknown };

/** The copies the drop and its page draw of the clock: never the real one. */
export const CLOCK_COPIES = ".core-drophead, .core-clockhead, [aria-hidden='true']";

/** The bar's own clock among `.topbar .topbar-clock` matches: the first that isn't one of the drop's copies. */
export function realClock<T extends ClockLike>(candidates: Iterable<T>): T | null {
  for (const node of candidates) if (!node.closest(CLOCK_COPIES)) return node;
  return null;
}
