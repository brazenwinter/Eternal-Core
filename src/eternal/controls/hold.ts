// Press and hold for the shell's own buttons (Core 2.0.0, T15Controls): L3 (Orbit, hold Home), R3 (Activities, hold
// its page) and Y (search, hold to talk to Jarvis), and every screen's holds through useMeanings (./useMeanings.ts). It
// works from a pass-through layer over any screen. A key on the keyboard has no hold: it taps.
// Core 2.3.0: the lengths come from the controls map (map.ts): HOLD_MS for a second meaning, CONFIRM_MS (with a ring)
// for anything final.
// Core 2.4.0: one hold rule for all of Core (./holdEngine.ts, shared with ../hold.tsx's usePressHold): the hold lasts while
// the button is really down, read from the controller (input.ts's corePadState); each hold writes one log line.
import { corePadState, type Action, type Handler } from "../../input";
import { browserClock, holdLogLine, runHold, type HoldRun } from "./holdEngine";
import { HOLD_MS } from "./map";
import { pressCue } from "./pressCue";
import "./press-cue.css";

type Origin = Parameters<Handler>[3];
/** The map's HOLD_MS, under its 2.0.0 name. */
export const SHELL_HOLD_MS = HOLD_MS;

const watching = new Map<Action, HoldRun>();

/** Starts watching a press of `action`: `tap` when it's let go quickly, `hold` once it's held `ms`. `onEnd` is told when
 *  the press is over or the hold fired (a ring can go). `where` names it in the log. */
export function pressOrHold(action: Action, origin: Origin, handlers: {
  tap: () => void; hold: () => void; ms?: number; onStart?: () => void; onEnd?: (held: boolean) => void; where?: string;
}) {
  if (origin === "interface") { handlers.tap(); return; }
  if (watching.has(action)) return;
  const ms = handlers.ms ?? SHELL_HOLD_MS;
  // Core 3.0.0: the press shows movement at once; the ring (onStart) or the hold takes over (pressCue.ts).
  pressCue(action, ms + 60);
  handlers.onStart?.();
  const run = runHold({
    ms, clock: browserClock,
    read: () => corePadState(action),
    onEnd: (outcome, heldMs) => {
      watching.delete(action);
      const line = holdLogLine(handlers.where ?? `${action} hold`, action, outcome, heldMs, ms);
      void import("../../api").then(({ api }) => api.log("info", line), () => {});
      if (outcome.result === "done") { handlers.onEnd?.(true); handlers.hold(); return; }
      if (outcome.result === "tap") handlers.tap();
      handlers.onEnd?.(false);
    },
  });
  if (!run.ended) watching.set(action, run);
}

/** True while a press of `action` is being watched here (a hold is under way). */
export const pressWatched = (action: Action) => watching.has(action);
