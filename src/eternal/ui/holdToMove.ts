// Core 2.3.0 (the 22 Dec control rules: "Hold A (0.6 s) picks anything movable up, everywhere"): for Aster's list editors
// (Settings › Tabs, Stremio's sections), a press of A is watched: let go quickly and the row does its own job (show or
// hide), hold it and the row is picked up to move. Only in Core's look; Aster mode keeps X to move.
import type { Handler, Result } from "../../input";
import { pressOrHold } from "../controls/hold";
import { HOLD_MS } from "../controls/map";
import { coreMarksOn } from "../shell/marks";

type Origin = Parameters<Handler>[3];

/** Call first in the editor's useInput (not while moving). Answers "silent" when it took the press, undefined otherwise. */
export function holdToMove(action: string, origin: Origin, handlers: { tap: () => void; hold: () => void }): Result | undefined {
  if (!coreMarksOn() || action !== "a") return undefined;
  pressOrHold("a", origin, { ms: HOLD_MS, tap: handlers.tap, hold: handlers.hold });
  return "silent";
}
