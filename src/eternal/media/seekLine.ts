// Core 3.5.0 (his 3.4.0 tour 20, "no way to scrub further in the video"; drawing 62, T34Seek): the time line is something
// you can land on. Left or right moves it 10 seconds a tap; held, 30 seconds a step, then 60. The video keeps playing while
// the dot and the time over it move; when he lets go it jumps once, so it never stutters along. The same in Music's full
// player (songs, podcasts and YouTube Music episodes) and in picture in picture.
// Rules and one small stepper, no imports, so node tests load it as it is (seekLine.test.mjs).

/** A tap. */
export const SEEK_TAP_S = 10;
/** A step while held, for the first SEEK_FAST_AFTER steps. */
export const SEEK_HOLD_S = 30;
/** A step while held after that. */
export const SEEK_FAST_S = 60;
export const SEEK_FAST_AFTER = 4;
/** Held steps come no closer together than this (the pad repeats faster). */
export const SEEK_STEP_GAP_MS = 320;
/** Where no letting go is heard (a keyboard, a press passed on over a game), the jump comes this long after the last step. */
export const SEEK_COMMIT_MS = 700;
/** After the jump the dot stays where it landed until the player reports a time near it, or this long. */
export const SEEK_LANDING_MS = 2000;

/** Pure: seconds for step `held` of a press (0: the tap itself; 1, 2 …: the steps while held). */
export function seekStepSeconds(held: number): number {
  if (held <= 0) return SEEK_TAP_S;
  return held <= SEEK_FAST_AFTER ? SEEK_HOLD_S : SEEK_FAST_S;
}

/** Pure: where the dot is: `base` moved by `delta`, kept inside the video (a little short of its end, so a jump never
 *  lands on the last frame and ends it). */
export function seekTarget(base: number, delta: number, duration: number): number {
  const end = duration > 0 ? Math.max(0, duration - 1) : Infinity;
  return Math.max(0, Math.min(end, base + delta));
}

/** Pure: "11:58", "1:02:05". */
export function seekClock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export type SeekerHooks = {
  position: () => number;
  duration: () => number;
  /** The one jump, when he lets go. */
  seek: (to: number) => void;
  /** Where the dot is now (null: following the video again). */
  show: (at: number | null) => void;
  now?: () => number;
  later?: (run: () => void, ms: number) => unknown;
  cancel?: (timer: unknown) => void;
};

/** One time line's presses. `press(1 | -1, repeat)` on each left or right (and each repeat while held), `release()` when
 *  it is let go; `stop()` drops a press in progress without jumping. */
export function createSeeker(hooks: SeekerHooks) {
  const now = hooks.now ?? (() => Date.now());
  const later = hooks.later ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const cancel = hooks.cancel ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let base: number | null = null;
  let delta = 0;
  let held = 0;
  let lastStep = 0;
  let commitTimer: unknown = null;
  let landingTimer: unknown = null;
  let landing: number | null = null;
  const target = () => seekTarget(base ?? hooks.position(), delta, hooks.duration());
  const clearCommit = () => { if (commitTimer !== null) cancel(commitTimer); commitTimer = null; };
  const release = () => {
    clearCommit();
    if (base === null) return;
    const to = target();
    base = null; delta = 0; held = 0;
    landing = to;
    hooks.show(to);
    if (landingTimer !== null) cancel(landingTimer);
    landingTimer = later(() => { landing = null; landingTimer = null; hooks.show(null); }, SEEK_LANDING_MS);
    hooks.seek(to);
  };
  return {
    press(direction: 1 | -1, repeat: boolean) {
      const at = now();
      if (base === null) {
        if (repeat) return; // a repeat with no press before it (the press went to another screen)
        base = landing ?? hooks.position();
        delta = direction * seekStepSeconds(0);
        held = 0;
        lastStep = at;
      } else if (repeat) {
        if (at - lastStep < SEEK_STEP_GAP_MS) return;
        held += 1;
        delta += direction * seekStepSeconds(held);
        lastStep = at;
      } else {
        // Another tap before the jump: it adds to the same move.
        held = 0;
        delta += direction * seekStepSeconds(0);
        lastStep = at;
      }
      hooks.show(target());
      clearCommit();
      commitTimer = later(release, SEEK_COMMIT_MS);
    },
    release,
    /** The player reported `position`: once it is near where the dot landed, the dot follows the video again. */
    heard(position: number) {
      if (landing === null || base !== null || Math.abs(position - landing) > 3) return;
      landing = null;
      if (landingTimer !== null) cancel(landingTimer);
      landingTimer = null;
      hooks.show(null);
    },
    stop() {
      clearCommit();
      if (base === null) return;
      base = null; delta = 0; held = 0;
      hooks.show(landing);
    },
    busy: () => base !== null,
  };
}
export type Seeker = ReturnType<typeof createSeeker>;
