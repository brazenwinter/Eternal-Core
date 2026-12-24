// Core 2.2.0 (the 2.1.0 tour, board T21Stremio): the small rules behind Ways to watch's "Play best match" countdown.
// A leaf with no imports, so node's test runner reads it as it is (src/autoplayRules.test.mjs).

/** The countdown: three seconds, then the Best match plays (3.2.0, board Tour31Ways; was four since 2.2.0). */
export const AUTOPLAY_MS = 3_000;
/** The countdown waits for the press that opened the page to settle (its release counts as input). */
export const AUTOPLAY_SETTLE_MS = 500;
/** The add-on tried first may be slow: the countdown starts once every add-on has answered, or this long after the
 *  first Best match turned up. */
export const AUTOPLAY_WAIT_MS = 4_000;

export type AutoplayPhase = "off" | "waiting" | "counting" | "stopped" | "done";

/** Whole seconds left to show ("Playing in 3" … "Playing in 1"); 0 once it's time. */
export function secondsLeft(elapsedMs: number, totalMs = AUTOPLAY_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return Math.ceil(totalMs / 1000);
  return Math.max(0, Math.ceil((totalMs - elapsedMs) / 1000));
}

/** How full the ring is, 0 to 1. */
export function ringFill(elapsedMs: number, totalMs = AUTOPLAY_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  return Math.min(1, elapsedMs / totalMs);
}

/** Whether the Best match is ready to count down: there is one that plays in Core, and either every add-on has
 *  answered or the first one did long enough ago. */
export function bestIsReady(hasBest: boolean, allAnswered: boolean, sinceFirstMs: number): boolean {
  return hasBest && (allAnswered || sinceFirstMs >= AUTOPLAY_WAIT_MS);
}

/** One step of the countdown. `idleMs` is how long since the last button or stick, `sinceArmMs` since he asked to watch,
 *  `elapsedMs` since the ring began. A button or stick once the opening press has settled stops it, while it waits for
 *  the Best match too (he's looking around himself). */
export function nextPhase(phase: AutoplayPhase, now: { ready: boolean; idleMs: number; elapsedMs: number; sinceArmMs?: number }): AutoplayPhase {
  switch (phase) {
    case "waiting": {
      const settled = (now.sinceArmMs ?? 0) - AUTOPLAY_SETTLE_MS;
      if (settled > 0 && now.idleMs < settled) return "stopped";
      return now.ready && now.idleMs >= AUTOPLAY_SETTLE_MS ? "counting" : "waiting";
    }
    case "counting":
      if (now.idleMs < now.elapsedMs) return "stopped";
      return now.elapsedMs >= AUTOPLAY_MS ? "done" : "counting";
    default: return phase;
  }
}

/** 3.2.0: whether the countdown is still live (waiting for the Best match, or counting): only then can a press, leaving
 *  the screen or the window losing the focus stop it. */
export function countsDown(phase: AutoplayPhase): boolean {
  return phase === "waiting" || phase === "counting";
}
