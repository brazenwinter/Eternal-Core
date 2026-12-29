// Core 3.4.0 (board M34Frames, plan "Frame limit" and "Room for frame generation"): pure rules for the frame limit for each game.
//
// The limit goes through the graphics driver, never inside the game, so nothing is hooked: Radeon Chill with its lowest and
// highest set to the same number (amd_controls.rs, AMD's own frame target works in full screen only). It is put back when the
// game closes. "Room for Lossless Scaling" lowers the limit a little at a time while the card is full, then stops.

export type Chill = { on: boolean; min: number; max: number };
export type ChillStep = { id: "chill" | "chill_min" | "chill_max"; value: boolean | number };

/** The steps that set Chill to one number, in an order the driver takes (its lowest never above its highest). */
export function chillPlan(now: Chill, limit: number): ChillStep[] {
  const steps: ChillStep[] = [];
  if (limit >= now.max) {
    if (now.max !== limit) steps.push({ id: "chill_max", value: limit });
    if (now.min !== limit) steps.push({ id: "chill_min", value: limit });
  } else {
    if (now.min !== limit) steps.push({ id: "chill_min", value: limit });
    if (now.max !== limit) steps.push({ id: "chill_max", value: limit });
  }
  if (!now.on) steps.push({ id: "chill", value: true });
  return steps;
}

/** The steps that put Chill back as it was before the game. */
export function chillRestore(now: Chill, before: Chill): ChillStep[] {
  const steps: ChillStep[] = [];
  // Widen first when needed so each step keeps lowest <= highest.
  if (before.max >= now.max) {
    if (now.max !== before.max) steps.push({ id: "chill_max", value: before.max });
    if (now.min !== before.min) steps.push({ id: "chill_min", value: before.min });
  } else {
    if (now.min !== before.min) steps.push({ id: "chill_min", value: before.min });
    if (now.max !== before.max) steps.push({ id: "chill_max", value: before.max });
  }
  if (now.on !== before.on) steps.push({ id: "chill", value: before.on });
  return steps;
}

/** Lossless Scaling's multiplier for a saved mode (adaptive and unknown count as 2). */
export const multiplierOf = (mode: string) => mode === "x3" ? 3 : mode === "x4" ? 4 : 2;

/** Where room starts: his own limit for the game when he set one, else the TV's rate shared out by the multiplier. */
export function roomStart(ownLimit: number | undefined, tvHz: number, mode: string): number {
  if (ownLimit && ownLimit > 0) return ownLimit;
  return Math.max(30, Math.floor((tvHz || 120) / multiplierOf(mode)));
}

export const ROOM = { full: 95, step: 3, floor: 30, window: 6 } as const;

/** One look at the last readings of the card (percent, newest last). Returns the next limit and whether Core has stopped:
 *  the card was full for the whole window, so the limit comes down by a few frames; once it isn't, Core stops for this game. */
export function roomStep(gpu: readonly (number | null)[], limit: number): { limit: number; settled: boolean } {
  const recent = gpu.slice(-ROOM.window).filter((value): value is number => value != null);
  if (recent.length < ROOM.window) return { limit, settled: false };
  const full = recent.every((value) => value >= ROOM.full);
  if (!full) return { limit, settled: true };
  const next = Math.max(ROOM.floor, limit - ROOM.step);
  return { limit: next, settled: next === limit };
}

/** The live estimate of Lossless Scaling's added delay (expanded overlay only): about one real frame is held back. Always an
 *  estimate, never a measurement. */
export function addedDelayMs(realFps: number | null | undefined): number | null {
  if (!realFps || !Number.isFinite(realFps) || realFps <= 0) return null;
  return Math.round(1000 / realFps);
}

/** Core 3.4.0 (board M34Motion3): the frame limit tile's line, at most `keep` points; a repeat of the last one marks that it
 *  stayed level. */
export function nextHistory(history: number[], limit: number | null, keep = 12): number[] {
  if (limit === null) return [];
  return [...history, limit].slice(-keep);
}
