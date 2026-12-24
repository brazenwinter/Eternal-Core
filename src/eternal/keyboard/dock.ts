// Core 3.2.0 (3.1.0 tour S2, board Tour31Search, his "more than half the screen is just the keyboard", a repeat line): one
// smaller black Core keyboard for every text box, docked under its field. 3.1.0 gave the small docked keyboard to Core
// Search only; every other box (Settings' search, Music, Stremio, pickers, every prompt) kept Aster's full-width keyboard at
// the foot. This hook, called from components/InlineKeyboard.tsx, gives each keyboard Core's look (keyboard.css):
// - a prompt (its field inside the keyboard's panel, TextPrompt): the field runs across the top under the bar, the keys
//   dock under it on the left, and the page shows on the right (Settings' results follow as you type);
// - a field elsewhere on the page: the keys dock just under it, on its left edge, or at the foot on that edge where there's
//   no room under it;
// - Core Search keeps its own place (core-search.css), with the same keys.
// Aster mode keeps Aster's keyboard. Logs `[core:keyboard]` once each time one opens, with where it sat.
import { useLayoutEffect, type RefObject } from "react";
import { api } from "../../api";
import { coreMarksOn } from "../shell/marks";
import { dockUnder } from "./dockRules";
import "./keyboard.css";

type TextField = HTMLInputElement | HTMLTextAreaElement;

export function useCoreKeyboardDock(panel: RefObject<HTMLElement | null>, field: RefObject<TextField | null>, search: boolean, suspended: boolean) {
  useLayoutEffect(() => {
    const dock = panel.current;
    const input = field.current;
    if (!dock || !input || suspended || !coreMarksOn()) return;
    const root = dock.ownerDocument.documentElement;
    const view = dock.ownerDocument.defaultView ?? window;
    const own = dock.classList.contains("core-s-dock"); // Core Search places its own
    const prompt = dock.contains(input);
    const kind = own ? "search" : prompt ? "prompt" : "field";
    // Data attributes, not classes: React owns the panel's className.
    dock.dataset.coreKb = kind;
    if (search) dock.dataset.coreKbFind = "";
    if (prompt) root.classList.add("core-kb-prompt");
    const place = () => {
      if (kind !== "field") return;
      const rem = parseFloat(view.getComputedStyle(root).fontSize) || 16;
      const side = parseFloat(view.getComputedStyle(root).getPropertyValue("--pad-x")) || 6.5 * rem;
      // offsetWidth/Height: the panel's entrance moves it with a transform, which doesn't change its size.
      const spot = dockUnder(input.getBoundingClientRect(), { width: dock.offsetWidth, height: dock.offsetHeight },
        { width: view.innerWidth, height: view.innerHeight }, rem, { side: Math.min(side, 6.5 * rem), foot: 2.25 * rem });
      dock.style.setProperty("--core-kb-left", `${spot.left}px`);
      dock.style.setProperty("--core-kb-top", `${spot.top}px`);
      return spot;
    };
    const spot = place();
    const box = { left: dock.offsetLeft, top: dock.offsetTop, width: dock.offsetWidth, height: dock.offsetHeight };
    void api.log("info", `[core:keyboard] ${kind}: keys at x=${Math.round(box.left)}..${Math.round(box.left + box.width)}, y=${Math.round(box.top)}..${Math.round(box.top + box.height)}`
      + (spot ? (spot.under ? ", under its field" : ", at the foot (no room under its field)") : ""));
    view.addEventListener("resize", place);
    return () => {
      view.removeEventListener("resize", place);
      delete dock.dataset.coreKb;
      delete dock.dataset.coreKbFind;
      if (prompt) root.classList.remove("core-kb-prompt");
    };
  }, [panel, field, search, suspended]);
}
