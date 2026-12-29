// Core 3.4.0 (drawing 24, board M34Skip): preview pictures while he holds left or right. Pure, no imports
// (skipRules.test.mjs).

/** One picture for every 10 seconds. */
export const SKIP_STEP = 10;

/** The five times the strip shows around where he'd land, on the 10-second grid, inside the film. */
export function stripTimes(target: number, duration: number): number[] {
  const end = duration > 0 ? Math.floor(duration / SKIP_STEP) * SKIP_STEP : Infinity;
  const centre = Math.max(0, Math.min(end, Math.round(target / SKIP_STEP) * SKIP_STEP));
  const times = [-2, -1, 0, 1, 2].map((step) => centre + step * SKIP_STEP).filter((time) => time >= 0 && time <= end);
  return times;
}

/** Which pictures to ask for, nearest first. A 4K film has no lighter copy here, so only the pictures next to him. */
export function wantedTimes(times: readonly number[], target: number, fourK: boolean, have: ReadonlySet<number>): number[] {
  return times.filter((time) => !have.has(time) && (!fourK || Math.abs(time - target) <= SKIP_STEP))
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
}

/** "1:08:30" or "8:30". */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** At most this many pictures kept for one film (the oldest go first); they're all cleared when the film closes. */
export const KEEP = 90;

// ---- Core 3.5.0 (his 3.4.0 tour 27, "cards that show image where rewinding is slow to load") ----

/** Pure: a picture already here to show at once in a cell whose own picture hasn't come yet: the nearest one within a
 *  minute (it is shown dimmed until its own arrives). */
export function nearestPicture(have: Iterable<number>, time: number, within = 60): number | undefined {
  let best: number | undefined;
  for (const at of have) {
    const gap = Math.abs(at - time);
    if (gap <= within && (best === undefined || gap < Math.abs(best - time))) best = at;
  }
  return best;
}

/** How many pictures the rough set has: one for every few minutes, at most ROUGH_MAX. */
export const ROUGH_MAX = 20;
/** The rough set starts this long after the film does, and takes one picture at a time this far apart. */
export const ROUGH_START_MS = 20_000;
export const ROUGH_GAP_MS = 2500;

/** Pure: the rough set's times, spread over the film on the 10-second grid (none for a film shorter than two minutes). */
export function roughTimes(duration: number): number[] {
  if (!(duration >= 120)) return [];
  const count = Math.min(ROUGH_MAX, Math.max(4, Math.floor(duration / 300)));
  const times = new Set<number>();
  for (let i = 0; i < count; i++) times.add(Math.round(((i + 0.5) * duration) / count / SKIP_STEP) * SKIP_STEP);
  return [...times].filter((time) => time < duration);
}

/** Pure: the error words that mean "not now" rather than "this time has no picture" (passed, gave way, the source said
 *  wait): those times may be asked for again. */
export function notNow(error: unknown): boolean {
  const text = String(error ?? "");
  return text === "dropped" || text === "yielded" || text === "busy";
}
