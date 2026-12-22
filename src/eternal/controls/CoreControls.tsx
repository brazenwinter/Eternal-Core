// One controller scheme on every page outside a game (Core 2.0.0, Vonn's 1.4.0 tour and board T15Controls; Core 2.3.0, his
// rules of 22 Dec and board T22ControlMap, the meanings in map.ts):
//   L3 Orbit · hold L3 Home           R3 Activities · hold R3 the Activities page
//   Y search (one search, this screen's own results first) · hold Y talk to Jarvis, on every screen and page
//   View (Select) only the shortcut key: View + a button is a shortcut (shortcuts.ts); no hold View for Settings
//   L2/R2 the top or bottom of a long list (where the screen has no use of its own for them)
//   Home twice: the game and the last Core screen (home.ts)
// A, B, X, Menu, the sticks and L1/R1 stay with each screen (the Control Center's hold A, Start and hold Y are in
// controlCenter/controls.tsx and extended.tsx). Mounted once by App.tsx; it takes only the buttons above and lets every
// other press through. Aster mode keeps Aster's own R3 (its Activities panel handles it).
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { coreFastNavigation, coreLeadStep, Layer, topPriority, useInput } from "../../input";
import { sound } from "../../sound";
import { useStore } from "../../store";
import { coreTopHintLabel } from "../../components/Hints";
import { useCoreMarks } from "../shell/marks";
import { openActivitiesPage } from "../activities/open";
import { pressOrHold } from "./hold";
import { registerShell, watchShortcuts } from "./shortcuts";
import { searchFirstFor, toggleActivities, useCoreShell } from "./state";
import { setShellMeaning } from "./useMeanings";
import { startTalking, VoicePanel } from "./VoicePanel";

type Section = "home" | "settings";

const MAX_STEPS = 400;
const MAX_JUMP_MS = 450;

/** What's focused now, roughly: enough to tell when a move changed nothing. */
function focusSignature() {
  const focused = [...document.querySelectorAll(".is-focused, [data-focused='true'], [aria-selected='true']")];
  return [document.activeElement, ...focused].map((el) => {
    if (!el || el === document.body) return "";
    const box = el.getBoundingClientRect();
    return `${el.tagName}:${Math.round(box.top)}:${Math.round(box.left)}`;
  }).join("|");
}

/** L2/R2: as if the D-pad were held to the end of the list, instantly. False when the screen didn't move at all. */
function jumpToEnd(direction: "up" | "down") {
  const started = performance.now();
  let steps = 0;
  coreFastNavigation(true);
  try {
    let before = focusSignature();
    for (let i = 0; i < MAX_STEPS && performance.now() - started < MAX_JUMP_MS; i++) {
      let result: ReturnType<typeof coreLeadStep> = false;
      flushSync(() => { result = coreLeadStep(direction); });
      if (result === false || result === "edge") break;
      const after = focusSignature();
      if (after === before) break;
      before = after;
      steps++;
    }
  } finally { coreFastNavigation(false); }
  return steps > 0;
}

/** Core's search, with the screen's own results first (2.3.0: one search everywhere). */
export function openCoreSearch(view: string) {
  if (useStore.getState().overlay) return;
  useCoreShell.setState({ searchFirst: searchFirstFor(view) });
  useStore.setState({ overlay: "search" });
}

export function CoreControls({ available, view, shellShortcuts, navigationOpen, navigationClosing, openNavigation, closeNavigation, goTo }: {
  /** Core can take the shell's buttons: loaded, past setup and the welcome, nothing launching, no text being typed. */
  available: boolean;
  view: string;
  /** The tab itself is in front (no page, menu or overlay over it). Since 2.3.0 Y and hold Y work on pages too. */
  shellShortcuts: boolean;
  navigationOpen: boolean;
  navigationClosing: boolean;
  openNavigation: () => void;
  closeNavigation: () => void;
  goTo: (section: Section) => void;
}) {
  const core = useCoreMarks();
  const latest = useRef({ goTo, openNavigation, closeNavigation, navigationOpen, view, available, shellShortcuts });
  latest.current = { goTo, openNavigation, closeNavigation, navigationOpen, view, available, shellShortcuts };

  useEffect(() => {
    useCoreShell.setState({ ready: true, available, navigationBusy: navigationOpen || navigationClosing });
  }, [available, navigationOpen, navigationClosing]);

  // 2.3.0: what the shell's actions do, for stand-ins (small pads' View, View + ↑) and shortcuts (shortcuts.ts).
  useEffect(() => {
    const ready = () => latest.current.available;
    const orbit = () => { if (!ready()) return; if (latest.current.navigationOpen) latest.current.closeNavigation(); else latest.current.openNavigation(); };
    const home = () => { if (ready()) latest.current.goTo("home"); };
    const activities = () => { if (!ready() || !core) return; if (latest.current.navigationOpen) latest.current.closeNavigation(); toggleActivities(); };
    const activitiesPage = () => { if (!ready() || !core) return; if (latest.current.navigationOpen) latest.current.closeNavigation(); openActivitiesPage(); };
    registerShell({ orbit, home, activities, activitiesPage, jarvis: startTalking, search: () => openCoreSearch(latest.current.view),
      settings: () => { if (ready()) latest.current.goTo("settings"); } });
    setShellMeaning("jarvis", () => { startTalking(); });
    watchShortcuts();
  }, [core]);

  useInput((action, repeat, _phase, origin) => {
    if (repeat) return action === "l3" || action === "r3" ? "silent" : false;
    if (action === "l3") {
      pressOrHold("l3", origin, {
        tap: () => { if (latest.current.navigationOpen) latest.current.closeNavigation(); else latest.current.openNavigation(); },
        hold: () => latest.current.goTo("home"),
      });
      return "silent";
    }
    if (action === "r3") {
      if (!core) return false;
      pressOrHold("r3", origin, {
        tap: () => { if (latest.current.navigationOpen) latest.current.closeNavigation(); toggleActivities(); },
        hold: () => { if (latest.current.navigationOpen) latest.current.closeNavigation(); openActivitiesPage(); },
      });
      return "silent";
    }
    if (action === "y" || action === "search") {
      // Every tab and page and Orbit (2.3.0), but not over a menu, a sheet or a dialog, which keep their own buttons.
      // Aster mode keeps Aster's own Y (App.tsx).
      const state = useStore.getState();
      if (!core || state.overlay || !navigationOpen && topPriority() >= Layer.overlay) return false;
      // A screen that still gives Y a job of its own (Install on a RomM game) keeps it until its slice moves it to X.
      const said = coreTopHintLabel("y");
      if (said && !/search|jarvis/i.test(said)) return false;
      pressOrHold(action, origin, {
        tap: () => { if (latest.current.navigationOpen) latest.current.closeNavigation(); openCoreSearch(latest.current.view); },
        hold: () => { if (latest.current.navigationOpen) latest.current.closeNavigation(); if (action === "y") startTalking(); },
      });
      return "silent";
    }
    return false;
  }, Layer.update - 3, available, undefined, undefined, true);

  // L2/R2, last of all: only a screen that has no use of its own for them gets here.
  useInput((action, repeat) => {
    if (action !== "lt" && action !== "rt") return false;
    if (view === "home") return false; // Home's rail and hero aren't a list
    if (repeat) return "silent";
    if (!jumpToEnd(action === "lt" ? "up" : "down")) return false;
    sound.move();
    return "silent";
  }, Layer.base + 1, available, undefined, undefined, true);

  return <VoicePanel />;
}
