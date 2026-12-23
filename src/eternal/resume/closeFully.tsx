// Core 2.3.0 (2.2.0 tour, his rule): "hold A for a full second on a Close button closes for good". Every Close game in
// Core works the same way: a press closes with Quick Resume (it suspends when Core may, else closes fully and says why);
// holding A for one second, with a ring filling, closes the game fully, suspended or running (a suspended game is let go
// first, so it hears the request to close and can save).
//
// One helper for every Close button, so they can't drift apart:
//   closeGameFully(game, where)       closes it for good and writes "[core:close] … closing fully (held A on <where>)"
//   useHoldToCloseFully({ ... })      binds the hold on A while a Close button has the focus: a tap does the button's own
//                                     press, a full second closes fully; returns the ring to draw in the button
//   CloseHoldRing                     the ring, as a 2.6 rem circle round the button's icon (or the button itself)
// Used by the game page (views/Details.tsx), the Control Center's bottom row (components/QuickMenu.tsx), Now Playing's
// Close game and Quick Resume's Close game fully (controlCenter/slotPanels.tsx). Other Close buttons call the same two.
// Core 2.4.0: the one Close helper (Now Playing's own copy, useHoldForGood, is gone), on the one hold rule (../hold.tsx), so
// a fix is made once; `forGood` lets a screen close its own way (Now Playing leaves the Control Center first), and the
// ring sits round the button's icon everywhere (T23Holds).
import type { ReactNode } from "react";
import { api } from "../../api";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { closeRunning, gameById, toast } from "../../store";
import type { Game } from "../../types";
import { HoldRing, usePressHold, type HoldState } from "../hold";
import { CONFIRM_MS, MAP } from "../controls/map";
import "./closeFully.css";

/** How long A is held on a Close button to close for good: the controls map's CONFIRM_MS, meaning "forGood". */
export const CLOSE_FULLY_MS = CONFIRM_MS;

/** The words for the hint bar beside a Close button: MAP.forGood's label. */
export const CLOSE_FULLY_HINT = MAP.forGood.label;

/** Closes a game for good, running or suspended. `where` names the button, for the log. */
export async function closeGameFully(game: Game | string, where = "Close game"): Promise<void> {
  const id = typeof game === "string" ? game : game.id;
  const name = (typeof game === "string" ? gameById(game)?.name : game.name) ?? id;
  api.log("info", `[core:close] ${name}: closing fully (held A on ${where})`);
  try {
    const resume = await import("./api");
    await resume.closeGame(id, { fully: true });
  } catch (error) {
    api.log("warn", `[core:close] ${name}: Quick Resume's close failed (${errorText(error)}), closing through the library`);
    try { await closeRunning(id); } catch (again) { toast(errorText(again), "warn"); }
  }
}

/** A Close button's ordinary press: close with Quick Resume (suspends when Core may, else closes fully and says why). */
export async function closeWithQuickResume(game: Game | string): Promise<void> {
  const id = typeof game === "string" ? game : game.id;
  try {
    const resume = await import("./api");
    await resume.closeGame(id, { fully: false });
  } catch (error) {
    api.log("warn", `[core:close] ${id}: Quick Resume's close failed (${errorText(error)}), closing through the library`);
    try { await closeRunning(id); } catch (again) { toast(errorText(again), "warn"); }
  }
}

/** The ring, a circle round the icon of the button it sits in (closeFully.css). Nothing until the hold shows. */
export function CloseHoldRing({ state, className }: { state: HoldState; className?: string }) {
  if (!state.holding) return null;
  return <span className={`core-close-ring-slot${className ? " " + className : ""}`} aria-hidden="true"><HoldRing state={state} /></span>;
}

export interface HoldToClose {
  /** A is held past a tap: the ring is filling. */
  holding: boolean;
  /** The ring to put inside the Close button (null while not held). */
  ring: (className?: string) => ReactNode;
  /** Ends a hold in progress with nothing done. */
  cancel: () => void;
}

/**
 * Binds hold-A-to-close-fully on a focused Close button. `active`: the Close button has the focus and A would press it.
 * `priority`: above the screen's own handler, so the press reaches this first. `onTap`: the button's ordinary press.
 * `before(run)`: where the screen closes itself first (the Control Center's leave); runs `run` straight away otherwise.
 */
export function useHoldToCloseFully({ game, active, priority, onTap, before, forGood, where }: {
  game: Game | null | undefined;
  active: boolean;
  priority: number;
  onTap: () => void;
  before?: (run: () => void) => void;
  /** In place of closeGameFully: the screen's own way to close it for good. */
  forGood?: () => void;
  where: string;
}): HoldToClose {
  const hold = usePressHold({
    action: "a", ms: CLOSE_FULLY_MS, where: `Close game (${where})`,
    onTap,
    onDone: () => {
      if (!game) return;
      const run = forGood ?? (() => void closeGameFully(game, where));
      if (before) before(run); else run();
    },
  });
  // meaning: forGood (hold A 1 s with a ring on a Close button; a tap is the button's own press, meaning: select)
  useInput((action, repeat, phase, origin, key) => action === "a" ? hold.handle(repeat, phase, origin, key) : false,
    priority, active && !!game, hold.holdRepeat);
  return {
    holding: hold.holding,
    ring: (className?: string) => <CloseHoldRing state={hold} className={className} />,
    cancel: hold.cancel,
  };
}

/** The hint pair for a focused Close button: what a press does, and the hold. */
export function closeHints(press: string): [["a", string], ["a", string]] {
  return [["a", press], ["a", t(CLOSE_FULLY_HINT)]];
}
