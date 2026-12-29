// Core 3.4.0 (boards M34Find, M34Steady, M34Wait): the pure rules behind trying channels and watching one. No imports with
// values, so node tests load it.

/** A channel gets this long to show its first picture before Core moves on ("No picture came"). */
export const FIRST_PICTURE_MS = 12_000;
/** After the first picture, the picture is watched this long to tell a real game from a still card. */
export const CHECK_MS = 4_000;
/** A video bit rate under this, all through the check, reads as a still card (a real game moves all over the picture). */
export const STILL_BITS = 150_000;
/** Seconds without the picture moving on before it counts as a freeze. */
export const FREEZE_S = 5;
/** Reconnects before Core moves to the next channel with the same game. */
export const RECONNECTS = 3;
/** How long one reconnect gets to bring the picture back. */
export const RECONNECT_WAIT_MS = 12_000;
/** The score timing choices (M34Wait), seconds; it starts at 1 minute. */
export const SCORE_DELAYS = [0, 15, 30, 60, 120, 180] as const;

/** Whether the check saw a still card: true, false, or null when it can't tell (then the channel plays). */
export function stillCard(bitrates: readonly (number | null)[]): boolean | null {
  const known = bitrates.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0);
  if (known.length < 2) return null;
  return Math.max(...known) < STILL_BITS;
}

export type FreezeState = { lastPos: number | null; stuckS: number };
export type Sample = { pos: number | null; buffering: boolean; paused: boolean; ended: boolean };

/** One second of watching: whether the picture moved on. A pause he made never counts; the end of a live stream does. */
export function freezeStep(state: FreezeState, sample: Sample): { state: FreezeState; frozen: boolean } {
  if (sample.paused) return { state: { lastPos: sample.pos, stuckS: 0 }, frozen: false };
  if (sample.ended) return { state: { lastPos: sample.pos, stuckS: FREEZE_S }, frozen: true };
  const moved = sample.pos !== null && state.lastPos !== null && sample.pos > state.lastPos + 0.2;
  const stuck = sample.buffering || !moved;
  const stuckS = stuck ? state.stuckS + 1 : 0;
  return { state: { lastPos: sample.pos ?? state.lastPos, stuckS }, frozen: stuckS >= FREEZE_S };
}

/** The frame rate mpv reports: the decoder's own estimate first, else what the stream says. */
export function frameRate(estimated: number | null, container: number | null): number | null {
  for (const value of [estimated, container]) if (typeof value === "number" && Number.isFinite(value) && value > 5 && value < 241) return value;
  return null;
}

/** "18 seconds missed", "1 min 5 s missed". */
export function missedText(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  return s < 60 ? `${s} seconds missed` : `${Math.floor(s / 60)} min ${s % 60} s missed`;
}

/** What the "none of them work" screen says, from why each was skipped. */
export function noneWorkLines(reasons: readonly ("none" | "card")[]): { title: string; detail: string } {
  const none = reasons.filter((reason) => reason === "none").length;
  const card = reasons.filter((reason) => reason === "card").length;
  const total = reasons.length;
  const title = total === 1 ? "The channel doesn’t work right now" : `None of the ${total} channels work right now`;
  const parts = [none ? `${none} gave no picture.` : "", card ? `${card} only ${card === 1 ? "shows" : "show"} a still card.` : ""].filter(Boolean);
  return { title, detail: parts.join(" ") };
}

/** The next score timing (A moves on, after the last comes Off). */
export function nextDelay(current: number): number {
  const index = SCORE_DELAYS.findIndex((value) => value === current);
  return SCORE_DELAYS[(index + 1) % SCORE_DELAYS.length];
}

export function delayLabel(seconds: number): string {
  return seconds <= 0 ? "Off" : seconds < 60 ? `${seconds} s` : `${seconds / 60} min`;
}
