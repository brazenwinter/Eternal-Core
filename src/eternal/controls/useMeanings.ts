// Core 2.3.0: a screen binds meanings, not buttons (controls.md §4a). `useMeanings(scope, handlers, priority, active)` wraps
// input.ts's useInput: each press is turned into its meaning through the map (map.ts's meaningOf), the screen's handler
// runs if it gave one, and every other press falls through (so the shell's L3, R3, hold Y and View keep working). Holds run
// through one pressOrHold with the map's two lengths; a hold to confirm (1 s) reports a ring the screen can show with
// <MeaningRing /> (./ring.tsx). A `clear` handler is fed by the right stick's sideways flick (and the screen's rows can call it on a
// finger swipe, see useSwipe); a `scroll` handler by the right stick's up and down.
// Movement (up/down/left/right) still goes to the screen's own useInput: the map doesn't decide where focus goes.
import { useState } from "react";
import { Layer, setCoreFlickReader, useInput, useRightStickFlick, useRightStickScroll, type Action, type Result } from "../../input";
import { pressOrHold } from "./hold";
import { CONFIRM_MS, createFlickReader, HOLD_MS, MAP, meaningOf, sideOf, type Meaning, type Scope } from "./map";

setCoreFlickReader(createFlickReader); // input.ts reads the right stick; the rule of a flick is the map's

export type Side = -1 | 0 | 1;
/** A meaning's handler: `side` is -1/1 for a pair (L1/R1, L2/R2, the flick's direction), 0 otherwise. For `scroll`, `side`
 *  is the stick's tilt (-1..1; hand it to stickScrollHandler, ./useStickScroll.ts) and `seconds` the frame's length. Return what a useInput handler returns. */
export type MeaningHandler = (side: number, seconds?: number) => Result;
export type MeaningHandlers = Partial<Record<Meaning, MeaningHandler>>;

/** Meanings the shell answers the same way everywhere unless a screen says otherwise (hold Y: Jarvis). Set once by
 *  CoreControls, so a screen that binds `search` keeps hold Y for Jarvis without naming it. */
const shellDefaults: MeaningHandlers = {};
export function setShellMeaning(meaning: Meaning, handler: MeaningHandler | undefined) {
  if (handler) shellDefaults[meaning] = handler; else delete shellDefaults[meaning];
}

/** Pairs repeat while held (tabs, list ends, a player's steps); every other meaning answers once per press. */
const REPEATS = new Set<Meaning>(["tabs", "subTabs", "listEnds", "playerSeek", "playerStep"]);

export type Ring = { action: Action; holding: boolean; ms: number } | undefined;

export function useMeanings(scope: Scope, handlers: MeaningHandlers, priority: number = Layer.view, active = true): { ring: Ring } {
  const [ring, setRing] = useState<Ring>(undefined);
  const has = (meaning: Meaning) => !!handlers[meaning];
  useInput((action, repeat, _phase, origin) => {
    const tap = meaningOf(action, "tap", scope, has);
    const held = meaningOf(action, "hold", scope, has) ?? meaningOf(action, "confirm", scope, has);
    const onTap = tap ? handlers[tap] : undefined;
    const onHold = held ? handlers[held] ?? (tap && has(tap) ? shellDefaults[held] : undefined) : undefined;
    if (!onTap && !onHold) return false;
    if (repeat) return tap && onTap && REPEATS.has(tap) ? onTap(sideOf(tap, action)) : "silent";
    if (onHold && held) {
      const confirm = MAP[held].gesture === "confirm";
      const ms = confirm ? CONFIRM_MS : HOLD_MS;
      pressOrHold(action, origin, {
        ms,
        tap: () => { if (tap && onTap) onTap(sideOf(tap, action)); },
        hold: () => onHold(sideOf(held, action)),
        onStart: confirm ? () => setRing({ action, holding: true, ms }) : undefined,
        onEnd: confirm ? () => setRing(undefined) : undefined,
      });
      return "silent";
    }
    return onTap!(sideOf(tap!, action));
  }, priority, active);
  useRightStickFlick((side) => { handlers.clear?.(side); }, priority, active && has("clear"));
  useRightStickScroll((value, seconds) => { handlers.scroll?.(value, seconds); }, priority, active && has("scroll"));
  return { ring };
}

