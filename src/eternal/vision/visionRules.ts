// Core 3.5.0 (drawing 50, A13Game): Aster Vision's row on Game settings, pure so node tests can read it.
// - Off for every game until he turns it on for that game (settings `eternal.asterVision`).
// - Never where the shared anti-cheat check says no or isn't sure (anticheat.ts): no switch there, the row says why.
// - Emulated games: not needed, Core already runs their emulators borderless (aster_guards.rs ASTER_VISION_EMULATORS).
// - The question asks once for each game; the first time, Core compares the frame rate for a minute before and after.
import type { AntiCheatAnswer } from "../anticheat/anticheat";

export type VisionRow =
  | { kind: "switch"; on: boolean }
  | { kind: "anti-cheat"; detail: string }
  | { kind: "unsure"; detail: string }
  | { kind: "checking" }
  | { kind: "not-needed"; detail: string };

/** What the row shows for one game. `answer` null: nothing asked yet. */
export function visionRow(answer: AntiCheatAnswer | null, emulated: boolean, on: boolean): VisionRow {
  if (emulated) return { kind: "not-needed", detail: "Borderless already" };
  if (!answer || answer.source === "asking") return { kind: "checking" };
  if (answer.verdict === "no") return { kind: "anti-cheat", detail: answer.product ? `Has anti-cheat · ${answer.product}` : "Has anti-cheat" };
  if (answer.verdict !== "clear") return { kind: "unsure", detail: "Core isn't sure" };
  return { kind: "switch", on };
}

export type VisionCheck = "pending" | "skipped" | { before: number; after: number; at: number } | undefined;

/** Whether turning it on asks the question first: once for each game, never again after that. */
export const visionAsks = (check: VisionCheck) => check === undefined;

/** Seconds of frame rates for each half of the comparison, and the settle time after it goes on. */
export const COMPARE_SECONDS = 60;
export const SETTLE_SECONDS = 5;
/** Fewer readings than this in a half (the game was in the background, the reader stopped): the half doesn't count. */
export const ENOUGH = 20;

/** The average of the readings that are a real frame rate (0 and gaps left out), rounded; null with too few. */
export function averageFps(samples: readonly number[]): number | null {
  const real = samples.filter((fps) => Number.isFinite(fps) && fps > 0);
  if (real.length < ENOUGH) return null;
  return Math.round(real.reduce((sum, fps) => sum + fps, 0) / real.length);
}

/** What Core tells him once: the two figures, and whether it costs frames (more than 5% or 3 fps down). */
export function compareLine(game: string, before: number, after: number): { line: string; costs: boolean } {
  const costs = after < before - Math.max(3, before * 0.05);
  const line = costs
    ? `Aster Vision in ${game}: ${before} fps before, ${after} with it. It costs frames here, so you may want it off in Game settings.`
    : `Aster Vision in ${game}: ${before} fps before, ${after} with it. No cost worth noting.`;
  return { line, costs };
}

/** Pure: the held list after a change (held while the first minute without it is measured). */
export function held(list: readonly string[], game: string, on: boolean): string[] {
  const rest = list.filter((id) => id !== game);
  return on ? [...rest, game] : rest;
}
