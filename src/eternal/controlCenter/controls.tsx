// The Control Center's buttons in Core 2.0.0 (Vonn's scheme, 1.4.0 tour; Start's rule from his notes after sign-off):
// - A opens the focused widget (enters its own buttons; a widget without buttons opens its page), B goes back;
// - hold A on a widget's card starts moving widgets: the stick moves it, A drops it, B puts it back. This is the one
//   hold-A mechanism for every widget, Core Control's double-width card included: a tap is passed on as A, so each
//   widget still decides what A does on its card (Core Control enters, Club and Media open, Aster's own widgets open);
// - Start opens the widget's extended view, hold Start its full page (extended.tsx), L1/R1 turn the Control Center's
//   pages, the left stick moves between widgets and the right stick turns only the focused widget's own pages (pager.ts);
// - Y searches, hold Y talks to Jarvis, as everywhere outside a game.
// Inside a widget after A, its own controls come first (the Performance widget keeps L1/R1 for the look).
// The holds run in a pass-through layer above every widget (QuickMenu.tsx), so a widget that answers A or Start on its
// own card can't swallow the press before the hold is decided.
import { useRef } from "react";
import { dispatch, type Action, type Handler, type Result } from "../../input";
import { useStore } from "../../store";
import { usePressHold } from "../hold";
import { pressOrHold } from "../controls/hold";
import { HOLD_MS } from "../controls/map";
import { startTalking } from "../controls/VoicePanel";

/** Held this long on a card, A starts moving widgets: the controls map's HOLD_MS (Core 2.4.0: was 650, a third length). */
export const REORDER_HOLD_MS = HOLD_MS;

type Origin = Parameters<Handler>[3];

// A widget that keeps the pad to itself on its card, without the Control Center's own "entered" state (Core Control:
// inside it, or in action mode or a list). `inside` stops hold A; `busy` stops Start too.
const owned = new Map<string, { inside: boolean; busy: boolean }>();
export function setWidgetOwnsPad(id: string, state: { inside: boolean; busy: boolean } | null) {
  if (state && (state.inside || state.busy)) owned.set(id, state); else owned.delete(id);
}
// 2.3.0: a widget's options sheet (options.tsx) owns the pad under "<id>:options", beside the widget's own state.
const states = (id: string) => [owned.get(id), owned.get(`${id}:options`)];
export const widgetInside = (id: string) => states(id).some((state) => !!state?.inside || !!state?.busy);
export const widgetBusy = (id: string) => states(id).some((state) => !!state?.busy);

/**
 * Hold A to reorder. `take` is called for every A by the Control Center's pass-through layer: it returns a result when
 * the press belongs to the hold (a tap is then sent on as A, through every screen, once the button comes up), or false
 * when the press should go on as usual.
 */
export function useWidgetReorderHold(start: () => void) {
  const owns = useRef(false);
  const passing = useRef(false);
  const hold = usePressHold({
    action: "a", ms: REORDER_HOLD_MS, where: "Move widgets (Control Center)",
    onTap: () => {
      passing.current = true;
      try { dispatch("a", false, "interface"); } finally { passing.current = false; }
    },
    onDone: start,
  });
  const take = (armed: boolean, repeat: boolean, phase: "press" | "release" | undefined, origin: Origin, key?: string): Result | false => {
    if (passing.current) return false;
    if (repeat || phase === "release") {
      if (!owns.current) return false;
      if (phase === "release") owns.current = false;
      return hold.handle(repeat, phase, origin, key);
    }
    if (!armed || origin === "interface") return false;
    owns.current = true;
    return hold.handle(repeat, phase, origin, key);
  };
  return {
    holding: hold.holding,
    take,
    /** The layer's padRepeat: the held A comes back to it while the hold owns it. */
    holdRepeat: (action: Action) => action === "a" && owns.current,
  };
}

/** Y on the Control Center: a tap leaves it for Core's search, a hold for Jarvis (push to talk, as on every page). */
export function searchFromCenter(leave: (action?: () => void, restore?: boolean, showMain?: boolean) => void, origin: Origin) {
  pressOrHold("y", origin, {
    tap: () => leave(() => useStore.setState({ overlay: "search" }), false, true),
    hold: () => leave(() => startTalking(), false, true),
  });
}
