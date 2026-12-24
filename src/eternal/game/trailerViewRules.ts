// Core 3.2.0 (3.1.0 tour G1, board Tour31Trailer): when the game page fades into its trailer. Pure, no imports with values,
// so node tests load it as it is (trailerView.test.mjs).

/** About 8 s with no input on a game page whose trailer plays behind it. */
export const TRAILER_IDLE_MS = 8000;
/** The page fades out over 0.8 s and comes back in 0.3 s. */
export const TRAILER_OUT_MS = 800;
export const TRAILER_BACK_MS = 300;
/** After the press that brings the page back, that button's release (and any repeat) is held this long at most, so a
 *  tap judged on release (hold A to pick up, a Close ring) never reaches the page. */
export const TRAILER_SWALLOW_MS = 1200;

/** What can stop the page fading: anything over it, the page being busy, or the screensaver taking over. */
export type TrailerBlock = {
  /** The page isn't the one in front, or something sits over it (Options, a sheet, achievements, a picker, Forge). */
  covered: boolean;
  /** This game runs or is suspended: its page shows Resume, not a store-like page. */
  playing: boolean;
  /** Typing in a field. */
  typing: boolean;
  /** The 60 s screensaver is up: it keeps its own rules. */
  ambient: boolean;
  /** Settings › the game page's trailer is off. */
  trailersOff: boolean;
};

/** Whether the page should fade into its trailer now. */
export function trailerViewReady(input: { idleMs: number; trailerShown: boolean; block: TrailerBlock }): boolean {
  if (!input.trailerShown || input.idleMs < TRAILER_IDLE_MS) return false;
  return !Object.values(input.block).some(Boolean);
}

/** Whether the trailer view ends: any input (idle reset), the trailer gone, or something blocking it. */
export function trailerViewEnds(input: { idleMs: number; trailerShown: boolean; block: TrailerBlock }): boolean {
  return input.idleMs < 400 || !input.trailerShown || Object.values(input.block).some(Boolean);
}
