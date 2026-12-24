// Core 3.2.0 (3.1.0 tour S2, board Tour31Search): where Core's one small keyboard docks. Pure, no imports with values, so
// node tests load it as it is (keyboard.test.mjs).

/** At 1080p: keys 54 px with 8 px between them, ten to a row: 612 px wide (rem: 1rem = 16 px at 1080p). */
export const KEY_REM = 3.375;
export const GAP_REM = 0.5;
export const KB_WIDTH_REM = 10 * KEY_REM + 9 * GAP_REM;
/** 16 px between a field and the keyboard under it. */
export const UNDER_REM = 1;

export type Box = { left: number; right: number; top: number; bottom: number };

/** Where the keyboard sits for a field elsewhere on the page: just under the field, its left edge on the field's (kept on
 *  screen); where there's no room under it, at the foot on that same left edge (the page then lifts the field above it, as
 *  Aster's keyboard already does). All in CSS px. */
export function dockUnder(field: Box, keyboard: { width: number; height: number }, screen: { width: number; height: number },
  rem: number, edge: { side: number; foot: number }): { left: number; top: number; under: boolean } {
  const left = Math.round(Math.min(Math.max(edge.side, field.left), Math.max(edge.side, screen.width - edge.side - keyboard.width)));
  const top = field.bottom + UNDER_REM * rem;
  if (top + keyboard.height <= screen.height - edge.foot) return { left, top: Math.round(top), under: true };
  return { left, top: Math.round(Math.max(0, screen.height - edge.foot - keyboard.height)), under: false };
}
