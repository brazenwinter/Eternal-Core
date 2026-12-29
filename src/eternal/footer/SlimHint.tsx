// Core 1.4.0: the footer becomes a slim hint (board T14MediaButton, second half). Every button means the same
// everywhere (A select, B back, X or ☰ options, Y search, View + Menu picture in picture, the capture button
// capture, Guide the Control Center), so the main footer shows only a screen's unusual actions, in one slim
// pill at the bottom right, for about four seconds after you arrive; it comes back each time you return to
// that screen. Home, Library and the Store show none. Aster mode keeps Aster's footer. Dialogs keep their own.
// Core 3.4.0 (his 3.3.0 tour 15, signed off "No button hints at the foot"): the pill goes too. Every button means the same
// everywhere (the controls map), and X opens a screen's options on every screen, so the foot stays clear for content.
import type { ReactNode } from "react";
import type { Hint } from "../../components/Hints";
import { Layer } from "../../input";
import { useCoreMarks } from "../shell/marks";
import { usualHint } from "../controls/map"; // 2.3.0: the controls map says what each button usually means
import "./slim-hint.css";

/** Screens whose every button means the usual: no hint at all. */
const QUIET_VIEWS = new Set(["home", "library", "steam", "xboxstore", "gamepass", "store"]); // 2.5.0: the one Store
const OPTIONS = /^(options|game options|more|menu)$/i;
const SEARCH = /search/i;

/** True while the slim footer replaces Aster's (Core's look, not Aster mode). */
export function useCoreSlimFooter() { return useCoreMarks(); }

/** The hints that say something a player wouldn't already expect. */
export function unusualHints(items: readonly Hint[], view: string, priority: number): Hint[] {
  if (priority < Layer.page && QUIET_VIEWS.has(view)) return [];
  return items.filter(([button, label]) => {
    const keys = Array.isArray(button) ? button : [button];
    if (keys.some((key) => key === "a" || key === "b" || key === "home" || key === "view" || key === "dpad" || key === "stick")) return false;
    if (keys.length === 1 && keys[0] === "y" && SEARCH.test(label)) return false;
    if (keys.length === 1 && (keys[0] === "x" || keys[0] === "menu") && OPTIONS.test(label.trim())) return false;
    if (keys.every((key) => usualHint(key, label.trim()))) return false; // the map's own words for that button
    return true;
  });
}

export function CoreSlimHint(_props: { items: readonly Hint[]; view: string; priority: number;
  children: (items: Hint[]) => ReactNode }): ReactNode {
  // 3.4.0 (tour 15): no button hints at the foot of any page.
  return null;
}
