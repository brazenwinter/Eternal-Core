// Core 2.3.0 (T22PiP, signed off 22 Dec: "the song card sits in Warp's middle like picture in picture. A new setting, 'Fade
// music while a game launches', fades it out, and Y keeps it playing during a launch"). The pure rules, kept apart so node
// tests load them as they are (warpMusicRules.test.mjs); warpMusic.tsx does the fading. Plain TypeScript, no imports.

/** How long the music takes to fade out. Core 3.2.0 (tour P2, his words: "it's stopping before the game even starts"):
 *  the fade starts at the game's first frame (the launch's "revealed" state), no longer when Warp starts.
 *  Core 3.3.0 (his 3.2.0 tour P5, "it should slowly lower volume until it fades out"): about 6 s, evenly in loudness. */
export const WARP_FADE_MS = 6000;
/** Core 3.3.0 (P5): how far down the fade goes before the pause (in decibels): quiet enough that stopping isn't heard. */
export const WARP_FADE_FLOOR_DB = -40;
/** Core 3.2.0: if the game never takes the screen, the music still fades this long after Warp began. */
export const WARP_FADE_SAFETY_MS = 30_000;
/** How quickly it comes back when Y keeps it after all. */
export const WARP_BACK_MS = 600;

export type WarpMusicMode = "fade" | "keep";
export type WarpMusicStage = "playing" | "fading" | "faded";

/** What this launch does with the music: the setting, turned round once for every press of Y. */
export function warpMusicMode(settingFades: boolean, presses: number): WarpMusicMode {
  const fade = presses % 2 === 0 ? settingFades : !settingFades;
  return fade ? "fade" : "keep";
}

/** The card shows only for a song that was playing when Warp began, and never with a video in picture in picture (the
 *  video has the middle then, and it already paused the music). */
export function warpMusicShows(state: { playing: boolean; pipActive: boolean; warpOn: boolean }): boolean {
  return state.warpOn && state.playing && !state.pipActive;
}

/** The music's level `elapsed` ms into a fade that started at `from` (0 to 1). Core 3.3.0 (P5): even in loudness, a
 *  straight line in decibels from the starting level down to WARP_FADE_FLOOR_DB, then silence. 3.2.0's curve fell fastest
 *  at the start (44% after 1 s, 11% after 2 s), which sounded like a dip and a long quiet tail. */
export function fadeLevel(elapsed: number, from = 1, ms = WARP_FADE_MS): number {
  if (ms <= 0) return 0;
  const t = Math.max(0, Math.min(1, elapsed / ms));
  if (t >= 1) return 0;
  return Math.max(0, from * Math.pow(10, (WARP_FADE_FLOOR_DB * t) / 20));
}

/** The words on the card's chip. */
export function warpMusicChip(mode: WarpMusicMode, stage: WarpMusicStage): string {
  if (mode === "keep") return "Keeps playing into the game";
  return stage === "faded" ? "Paused for the game" : "Fading out as the game starts";
}

/** The hint beside Y: what a press does now. */
export function warpMusicHint(mode: WarpMusicMode): string {
  return mode === "fade" ? "Keep the music" : "Fade the music";
}

// ---- Core 3.2.0 (tour P2): when the fade runs ------------------------------------------------------------------

/** The launch as the store has it, only the parts the music needs. */
export type LaunchLook = { id: string; phase: "starting" | "started" | "timeout" | "error"; revealed?: boolean } | null;

/** Whether the game has taken the screen: the curtain released at its first frame, or its window said it's ready. */
export function launchHandedOff(launch: LaunchLook, id: string): boolean {
  return !!launch && launch.id === id && (launch.phase === "started" || !!launch.revealed);
}

/** Whether this launch ended without the game: dropped, replaced by another, or failed. */
export function launchEnded(launch: LaunchLook, id: string): boolean {
  return !launch || launch.id !== id || launch.phase === "error" || launch.phase === "timeout";
}

/**
 * What the music does now. "wait" leaves it as it is; "fade" fades it out (and pauses it at the end); "back" brings it
 * back to full if it had begun to fade. Until the game's first frame it plays at full level; then it fades over
 * WARP_FADE_MS while the game takes the screen. The safety net fades it anyway once WARP_FADE_SAFETY_MS have passed with
 * no first frame. A launch that ends without the game gives it back.
 */
export function launchMusicAction(state: { mode: WarpMusicMode; handedOff: boolean; ended: boolean; elapsed: number }): "wait" | "fade" | "back" {
  if (state.handedOff) return state.mode === "fade" ? "fade" : "back";
  if (state.ended) return "back";
  if (state.mode === "keep") return "back";
  return state.elapsed >= WARP_FADE_SAFETY_MS ? "fade" : "wait";
}
