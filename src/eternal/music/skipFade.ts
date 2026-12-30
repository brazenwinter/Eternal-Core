/**
 * Core 4.0.0 (his 3.5.0 tour 14): the short fade on a skip. The song's name changes the moment he presses; the sound
 * blends: the old song goes down over a third of a second while the presses settle (Core waits 350 ms for more), and
 * the song asked for comes up over the same third of a second once it plays. A song that ends by itself, a podcast or a
 * file never fades this way. Settings › Music › Fades (`musicFades`, on at first).
 */
import type { GotoWhat } from "./oneList";

export const SKIP_FADE_MS = 333;

export type SkipFadePlan = { nameAt: 0; outMs: number; inMs: number };

/** What a skip does to the name and the sound, or null (no fade: the switch is off, or the song ended by itself). */
export function skipFadePlan(fades: boolean, what: GotoWhat): SkipFadePlan | null {
  if (!fades || what === "song ended") return null;
  return { nameAt: 0, outMs: SKIP_FADE_MS, inMs: SKIP_FADE_MS };
}

/** The level a fade has reached `at` ms after it began (0 to 1), from `from` to `to` over `ms`. */
export function fadeLevel(from: number, to: number, ms: number, at: number): number {
  if (ms <= 0 || at >= ms) return to;
  if (at <= 0) return from;
  return from + ((to - from) * at) / ms;
}
