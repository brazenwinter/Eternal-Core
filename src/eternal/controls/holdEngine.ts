// Core 2.4.0: the one hold rule for all of Core (2.3.0 tour: "close game button broken, it just halfway fills then doesn't
// work"; "Sleep does not work either"). Board: T23Holds. Review: tour23/review-2.3.0-signed.md, "Sleep and Close game stop
// halfway".
//
// A hold lasts while the button is really down, read from the controller's own state on every tick. Nothing else keeps it
// alive: not the repeats input.ts sends to the screen in front (2.3.0 cancelled a hold after 0.52 s without one, which is
// what stopped the ring at about 55 %), not which screen ranks first. It ends one of three ways:
//   done      held for the whole length (0.6 s for a second meaning, 1 s with a ring to confirm);
//   tap       let go before TAP_LIMIT_MS (the map's 0.42 s): the button's ordinary press;
//   cancel    let go between the two (nothing happens), or the screen that took the press went away, the window lost the
//             focus, the mouse took over, or no controller could be read at all for SILENCE_MS.
// The ring shows from RING_SHOWS_MS (0.28 s), as drawn on the board.
//
// Pure: no imports at run time, a clock passed in, so node's tests drive it with a fake clock. hold.tsx (screens that own
// the press, with a ring) and hold.ts (pressOrHold, the shell's pass-through holds) are both built on it.
import type { Action } from "../../input";

/** Let go before this and a press is a tap: the controls map's TAP_LIMIT_MS (a test keeps them equal; this file imports
 *  nothing at run time, so node's tests load it as it is). */
export const TAP_WINDOW_MS = 420;
/** When the ring starts to show (T23Holds: "0.28 s ring shows"). */
export const RING_SHOWS_MS = 280;
/** No controller readable at all for this long (not a release, just nothing): the hold gives up. */
export const SILENCE_MS = 2000;
/** How often the button is read. */
export const READ_EVERY_MS = 20;
/** Core 3.4.0 (code check N1205): two reads further apart than this mean the interface stalled; that gap isn't
 *  counted as held, since nobody read the button meanwhile. */
export const STALL_MS = 200;

/** What the controller says about the held button right now. "pointer": the mouse took over mid-hold. */
export type PadReading = "down" | "up" | "unknown" | "pointer";
export type CancelReason = "early" | "owner" | "blur" | "hidden" | "pointer" | "silence" | "gone" | "stopped";
export type HoldOutcome = { result: "done" } | { result: "tap" } | { result: "cancel"; reason: CancelReason };

/** Plain words for the log. */
export const CANCEL_WORDS: Readonly<Record<CancelReason, string>> = {
  early: "let go after a tap but before the end",
  owner: "the screen that took the press went away",
  blur: "Core's window lost the focus",
  hidden: "the window was hidden",
  pointer: "the mouse took over",
  silence: "no controller could be read",
  gone: "the button went away",
  stopped: "stopped by the screen",
};

export interface HoldClock {
  now(): number;
  /** Calls `tick` every `ms`; answers the function that stops it. */
  every(ms: number, tick: () => void): () => void;
}

export interface HoldRun {
  /** The button came up (a key's keyup, a pointer's up, input.ts's release). */
  release(): void;
  /** Ends it with nothing done. */
  cancel(reason: CancelReason): void;
  /** Milliseconds since the press. */
  elapsed(): number;
  readonly ended: boolean;
}

export interface HoldOptions {
  /** The hold's length: the map's HOLD_MS (0.6 s) or CONFIRM_MS (1 s, with a ring). */
  ms: number;
  clock: HoldClock;
  /** The button's real state. Leave it out for a key or a pointer, whose release is told with release(). */
  read?: () => PadReading;
  tapMs?: number;
  silenceMs?: number;
  /** Called once, with how long the button was held. */
  onEnd: (outcome: HoldOutcome, heldMs: number) => void;
}

/** Starts a hold at the press. */
export function runHold({ ms, clock, read, tapMs = TAP_WINDOW_MS, silenceMs = SILENCE_MS, onEnd }: HoldOptions): HoldRun {
  const started = clock.now();
  let lastSeen = started;
  let ended = false;
  let stop: (() => void) | undefined;
  // Core 3.4.0 (code check N1205): the hold is timed from `base`, which a stall moves on, so a tap read late after the
  // interface froze never counts as a full hold.
  let base = started;
  let lastTick = started;
  const finish = (outcome: HoldOutcome) => {
    if (ended) return;
    ended = true;
    stop?.();
    onEnd(outcome, clock.now() - started);
  };
  const elapsed = () => clock.now() - base;
  // A press the controllers never showed as down (one sent by an external keyboard standing in for a pad) can't be read:
  // its "up" says nothing, so it ends on its release (or SILENCE_MS).
  let seenDown = read?.() === "down";
  let lastDown: number | undefined = seenDown ? started : undefined;
  const release = () => {
    if (ended) return;
    const now = clock.now();
    // Let go after a stall: judged by when the button was last seen down, not by the late clock.
    const held = read && seenDown && lastDown !== undefined && now - lastTick > STALL_MS ? lastDown - base : now - base;
    finish(held >= ms ? { result: "done" } : held < tapMs ? { result: "tap" } : { result: "cancel", reason: "early" });
  };
  const tick = () => {
    if (ended) return;
    const now = clock.now();
    if (now - lastTick > STALL_MS) base += now - lastTick - READ_EVERY_MS;
    lastTick = now;
    let reading = read ? read() : "down";
    if (reading === "up" && !seenDown) reading = "unknown";
    if (reading === "pointer") { finish({ result: "cancel", reason: "pointer" }); return; }
    if (reading === "up") { release(); return; }
    if (reading === "down") { lastSeen = now; lastDown = now; seenDown = true; }
    else if (now - lastSeen > silenceMs) { finish({ result: "cancel", reason: "silence" }); return; }
    // Core 3.4.0 (code check N0349): once the pad has shown the button down, the hold finishes only on a "down"
    // reading, so a controller that drops out mid-hold never confirms Close or Sleep (it ends on SILENCE_MS).
    if (now - base >= ms && (reading === "down" || !seenDown)) finish({ result: "done" });
  };
  stop = clock.every(READ_EVERY_MS, tick);
  return {
    release,
    cancel: (reason) => finish({ result: "cancel", reason }),
    elapsed,
    get ended() { return ended; },
  };
}

/** The browser's clock. */
export const browserClock: HoldClock = {
  now: () => performance.now(),
  every: (ms, tick) => { const timer = setInterval(tick, ms); return () => clearInterval(timer); },
};

/** The one log line a hold writes ([core:hold]), from its outcome. */
export function holdLogLine(where: string, action: Action | string, outcome: HoldOutcome, heldMs: number, ms: number): string {
  const after = `after ${Math.round(heldMs)} ms of ${ms}`;
  if (outcome.result === "done") return `[core:hold] ${where}: held ${action} finished (${after})`;
  if (outcome.result === "tap") return `[core:hold] ${where}: ${action} tapped (${after})`;
  return `[core:hold] ${where}: held ${action} cancelled, ${CANCEL_WORDS[outcome.reason]} (${after})`;
}
