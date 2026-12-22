// Core 2.3.0 (T22PiP, signed off 22 Dec: "the song card sits in Warp's middle like picture in picture. A new setting, 'Fade
// music while a game launches', fades it out, and Y keeps it playing during a launch"). The pure rules, kept apart so node
// tests load them as they are (warpMusicRules.test.mjs); warpMusic.tsx does the fading. Plain TypeScript, no imports.

/** How long the music takes to fade out once Warp has started. */
export const WARP_FADE_MS = 3000;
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

/** The music's level `elapsed` ms into a fade that started at `from` (0 to 1): eased, so the end is gentle. */
export function fadeLevel(elapsed: number, from = 1, ms = WARP_FADE_MS): number {
  if (ms <= 0) return 0;
  const t = Math.max(0, Math.min(1, elapsed / ms));
  return Math.max(0, from * (1 - (1 - Math.pow(1 - t, 2))));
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
