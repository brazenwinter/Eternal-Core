// Core 4.0.0 (item 27): the page's stall rule, pure for the node tests. A 250 ms timer that comes back more than 2 s late means the
// page's script stood still that long. A hidden page (Windows throttles its timers) never counts.
export const TICK_MS = 250;
export const HANG_MS = 2_000;

/** The stall in ms (the gap minus the tick), or 0 when it isn't one. */
export function pageStall(gapMs: number, hidden: boolean): number {
  if (hidden || !Number.isFinite(gapMs)) return 0;
  const stall = Math.round(gapMs - TICK_MS);
  return stall > HANG_MS ? stall : 0;
}
