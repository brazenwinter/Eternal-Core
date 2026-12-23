// Core 1.4.0: the footer becomes a slim hint (board T14MediaButton, second half). Every button means the same
// everywhere (A select, B back, X or ☰ options, Y search, View + Menu picture in picture, the capture button
// capture, Guide the Control Center), so the main footer shows only a screen's unusual actions, in one slim
// pill at the bottom right, for about four seconds after you arrive; it comes back each time you return to
// that screen. Home, Library and the Store show none. Aster mode keeps Aster's footer. Dialogs keep their own.
import { useEffect, useState, type ReactNode } from "react";
import type { Hint } from "../../components/Hints";
import { Layer } from "../../input";
import { useMusic } from "../../music";
import { useStore } from "../../store";
import { useCoreMarks, useReducedMotionSetting } from "../shell/marks";
import { usualHint } from "../controls/map"; // 2.3.0: the controls map says what each button usually means
import "./slim-hint.css";

const SHOW_MS = 4000;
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

/** Core 2.0.0 (the 1.4.0 tour's "footer twice"): full pages that draw their own hints. Aster hid its footer under them with
 *  `.app:has(.cc-fullscreen) > .hintbar`, which stopped matching once the slim pill wrapped the footer. */
const OWN_HINTS = ".cc-fullscreen.is-open, .np-stage, [data-core-own-hints]";

export function CoreSlimHint({ items, view, priority, children }: { items: readonly Hint[]; view: string; priority: number;
  children: (items: Hint[]) => ReactNode }) {
  const controlCenter = useStore((state) => state.overlay === "menu");
  const stage = useMusic((state) => state.fullscreen);
  const covered = controlCenter || stage || (typeof document !== "undefined" && !!document.querySelector(OWN_HINTS));
  const list = covered ? [] : unusualHints(items, view, priority);
  const key = `${view}|${JSON.stringify(list)}`;
  const [shownFor, setShownFor] = useState<string | null>(null);
  const reduced = useReducedMotionSetting();
  useEffect(() => {
    if (!list.length) return;
    setShownFor(key);
    const timer = window.setTimeout(() => setShownFor((current) => current === key ? null : current), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  return <div className={`core-slim-hint${shownFor === key ? " is-shown" : ""}${reduced ? " is-still" : ""}`} aria-hidden={shownFor !== key || undefined}>
    {children(list)}
  </div>;
}
