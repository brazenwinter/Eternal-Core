// Lossless Scaling as one choice: how many frames it adds. Pure, so it can be tried without Aster.

export type FrameProfile = { frameGeneration: string; mode: string; olderMode: string; multiplier: number; target: number };
/** `text` is a number to show as it is; without it frame generation is off. */
export type FrameStep = { text?: string; change: Partial<FrameProfile> };
export type FrameChoice = {
  /** What is chosen: the multiplier, or the frame rate to reach when the frames are added as needed. */
  label: "Frame multiplier" | "Target frame rate";
  topic: "lossless:multiplier" | "lossless:target";
  at: number;
  steps: FrameStep[];
  /** Added frames between one of the game's own and the next, as the picture shows them. Nothing to count when they are
   *  added as needed: how many depends on the game. */
  added: number | null;
};

const OFF = "Off";
/** The most Lossless Scaling can add: 20X. */
export const MOST_ADDED = 19;

const range = (from: number, to: number, step: number) => Array.from({ length: (to - from) / step + 1 }, (_, index) => from + index * step);
/** The slider goes as far as Lossless Scaling does, like the one in its page. */
const TIMES = range(2, 20, 1), TARGETS = range(30, 360, 5);

/** Every stop of the slider. One chosen elsewhere, in use or left a moment ago (`own`), has a stop too: 144 FPS can be taken back. */
function stops(list: number[], value: number, own = value) {
  const values = [...new Set([...list, value, own])].sort((one, other) => one - other);
  return { at: values.indexOf(value), values };
}

/** What `own` is once the value in use is left. */
export function leaving(profile: FrameProfile, own?: number): number | undefined {
  const adaptive = profile.mode === "ADAPTIVE", list = adaptive ? TARGETS : TIMES, value = adaptive ? profile.target : profile.multiplier;
  return list.includes(value) ? own : value;
}

const between = (times: number) => Math.min(MOST_ADDED, times - 1);

/** `technology` is the one to come back to when frame generation is off, `own` a value of the player's (see `leaving`). */
export function frameChoice(profile: FrameProfile, technology = "LSFG4", own?: number): FrameChoice {
  const off = profile.frameGeneration === OFF;
  const frameGeneration = off ? technology === OFF ? "LSFG4" : technology : profile.frameGeneration;
  const adaptive = profile.mode === "ADAPTIVE" && frameGeneration !== "LSFG1" && frameGeneration !== "LSFG2";
  const place = (at: number, steps: FrameStep[], added: number | null): FrameChoice => ({
    label: adaptive ? "Target frame rate" : "Frame multiplier", topic: adaptive ? "lossless:target" : "lossless:multiplier",
    at: off ? 0 : at + 1, added: off && added != null ? 0 : added,
    steps: [{ change: { frameGeneration: OFF } }, ...steps.map((step) => ({ ...step, change: { frameGeneration, ...step.change } }))] });
  if (frameGeneration === "LSFG1") return place(0, [{ text: "2X", change: {} }], between(2));
  if (frameGeneration === "LSFG2") {
    const at = Math.max(0, ["X2", "X3", "X4"].indexOf(profile.olderMode));
    return place(at, [2, 3, 4].map((value) => ({ text: value + "X", change: { olderMode: "X" + value } })), between(at + 2));
  }
  if (adaptive) {
    const { at, values } = stops(TARGETS, profile.target, own);
    return place(at, values.map((target) => ({ text: target + " FPS", change: { target } })), null);
  }
  const { at, values } = stops(TIMES, profile.multiplier, own);
  return place(at, values.map((multiplier) => ({ text: multiplier + "X", change: { multiplier } })), between(profile.multiplier));
}

/** The places of the picture, always the same ones: only which are filled changes, so that a piece can come and go. */
export type Place = { key: string; added: boolean; filled: boolean };
export const framePlaces = (added: number | null): Place[] => [
  { key: "first", added: false, filled: true },
  ...Array.from({ length: MOST_ADDED }, (_, index) => ({ key: "added-" + index, added: true, filled: index < (added ?? 0) })),
  { key: "next", added: false, filled: added != null },
];

/** Pieces come one after the other, and leave the other way round. The turn of each, 0 for the ones that stay. */
export function turns(before: Place[], now: Place[]): number[] {
  const coming = now.flatMap(({ filled }, index) => filled && !before[index]?.filled ? [index] : []);
  const leaving = now.flatMap(({ filled }, index) => !filled && before[index]?.filled ? [index] : []).reverse();
  return now.map((_, index) => Math.max(0, coming.indexOf(index), leaving.indexOf(index)));
}
