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

// Core 3.3.0 (his 3.2.0 tour G1, "fades to a black screen, not the trailer"): the view starts on a picture that moves,
// not on a layer marked shown, and ends when that picture stops for 1.5 s. A native trailer is looked at twice a second:
// its time has to move between two looks.

/** A trailer that hasn't moved for this long counts as stopped: the view ends and the game's art shows instead. */
export const TRAILER_STALL_MS = 1500;

/** What the last look at the native trailer saw. */
export type PictureSample = { time: number; firstAt: number; movedAt: number; moved: boolean };
export type VideoLike = { currentTime: number; paused: boolean; ended: boolean; readyState: number };

/** One look at the native trailer's video: whether its time moved since the last look (and when it last did). */
export function samplePicture(previous: PictureSample | null, video: VideoLike | null, at: number): PictureSample | null {
  if (!video) return null;
  const advancing = !!previous && !video.paused && !video.ended && video.readyState >= 3 && video.currentTime > previous.time + 0.05;
  if (!previous) return { time: video.currentTime, firstAt: at, movedAt: 0, moved: false };
  return { time: video.currentTime, firstAt: previous.firstAt, movedAt: advancing ? at : previous.movedAt, moved: previous.moved || advancing };
}

/** Whether the native trailer's picture is moving now: it moved, and not longer ago than the stall limit. */
export function pictureMoving(sample: PictureSample | null, at: number): boolean {
  return !!sample && sample.moved && at - sample.movedAt < TRAILER_STALL_MS;
}

/** Whether a shown native trailer is stuck (black or frozen) and should give way to the game's art: it hasn't moved for
 *  the stall limit, counted from its last move or, if it never moved, from when it was first seen. */
export function pictureStuck(sample: PictureSample | null, at: number): boolean {
  if (!sample) return false;
  return at - (sample.moved ? sample.movedAt : sample.firstAt) >= TRAILER_STALL_MS;
}
