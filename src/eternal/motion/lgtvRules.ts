// Core 3.3.0 (his 3.2.0 tour, R1 and R2): when Core asks the TV to come on, and for how long. Pure, so node's test runner
// reads it (lgtvRules.test.mjs); lgtv.ts uses it.

/** After Core starts and after every Windows resume the network can take a while: the wake keeps trying for 2 minutes. */
export const WAKE_AFTER_START_S = 120;
/** A press after the screen went dark: 20 s is plenty, the network is up. */
export const WAKE_ON_PRESS_S = 20;
/** No input for this long and the TV may have gone dark by itself (its own timer, or Windows turning the screens off). */
export const DARK_AFTER_IDLE_MS = 10 * 60_000;
/** Never ask the TV more often than this for a press (each ask opens a connection to the TV). */
export const PRESS_GAP_MS = 60_000;
/** Windows' resume report and the page's timer-gap check can both see the same wake: one ask. */
export const SAME_WAKE_MS = 30_000;

/** R2: a press (any controller, key or mouse) after Core's screensaver turned the TV off, or after a long quiet spell in
 *  which the TV or Windows may have turned the screen off, brings the TV back on Core's input. */
export function relightOnPress({ offByCore, idleBeforeMs, sinceLastAskMs }: { offByCore: boolean; idleBeforeMs: number; sinceLastAskMs: number }): boolean {
  if (sinceLastAskMs < PRESS_GAP_MS) return false;
  return offByCore || idleBeforeMs >= DARK_AFTER_IDLE_MS;
}

/** Core 3.3.0 (review): how long after his own "Turn off" a press starts to count: closing the card is part of turning it off. */
export const HIS_OFF_SETTLE_MS = 15_000;
/** Core 3.3.0 (review): he turned the TV off from Core (the Screens card, Jarvis). There may be no remote to turn it on with, so
 *  the next press brings it back, as after the screensaver; not while a game or a film of his plays on the monitor. */
export function relightAfterHisOff({ sinceOffMs, sincePressAskMs, onMonitor }: { sinceOffMs: number; sincePressAskMs: number; onMonitor: boolean }): boolean {
  return sinceOffMs >= HIS_OFF_SETTLE_MS && sincePressAskMs >= PRESS_GAP_MS && !onMonitor;
}

/** R1: whether a wake reason is a new one, or the same wake already asked for a moment ago (resume report + timer gap). */
export function newWake(sinceLastWakeMs: number): boolean { return sinceLastWakeMs >= SAME_WAKE_MS; }

/** Core 3.3.0 (second review): the TV Core or he turned off is on again, on Core's input or because he turned it on for something
 *  else ("other"). "inUse" alone isn't enough: Rust also says it when it couldn't read the power state. */
export function tvIsBack(outcome: string, woke?: string): boolean {
  return outcome === "done" || outcome === "inUse" && woke === "other";
}

/** The log's words for what a wake did ("Core turned the TV on", "the TV was already on" …). */
export function wakeWords(outcome: string, woke?: string): string {
  if (outcome !== "done") return outcome;
  return woke === "core" ? "Core turned the TV on" : woke === "screen" ? "Core turned the TV's screen back on"
    : woke === "already" ? "the TV was already on" : "done";
}
