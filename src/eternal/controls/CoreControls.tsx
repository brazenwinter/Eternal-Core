// One controller scheme on every page outside a game (Core 2.0.0, Vonn's 1.4.0 tour and board T15Controls; Core 2.3.0, his
// rules of 22 Dec and board T22ControlMap, the meanings in map.ts):
//   L3 Orbit · hold L3 Home           R3 Activities · hold R3 the Activities page
//   Y search at once (a page with its own search claims it first, state.ts claimSearch); no hold Y (3.0.0)
//   Select: hold 0.6 s talk to Jarvis until let go · tap Jarvis's page (3.0.0, his map of 22 Dec)
//   L2/R2 the top or bottom of a long list (where the screen has no use of its own for them)
//   Home (read in Rust, src-tauri/src/eternal/home_keys.rs): tap the Control Center, twice the game and Core (home.ts), hold
//   then let go the open windows; Home + a button is a shortcut (shortcuts.ts, map.ts SHORTCUT_ACTIONS)
// A, B, X, Menu, the sticks and L1/R1 stay with each screen (the Control Center's hold A, Start and hold Y are in
// controlCenter/controls.tsx and extended.tsx). Mounted once by App.tsx; it takes only the buttons above and lets every
// other press through. Aster mode keeps Aster's own R3 (its Activities panel handles it).
// Core 2.5.0 (his rule, 22 Dec: "Orbit and activities should be openable from ALL pages"): L3 and R3 no longer come through
// a layer here, which any screen ranked above could swallow. input.ts hands them to ./shellButtons.ts before every screen;
// this component gives it App's navigation (installShellButtons).
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { coreFastNavigation, coreLeadStep, Layer, topPriority, useInput } from "../../input";
import { sound } from "../../sound";
import { useStore } from "../../store";
import { coreTopHintLabel } from "../../components/Hints";
import { useCoreMarks } from "../shell/marks";
import { openActivitiesPage } from "../activities/open";
import { installShellButtons } from "./shellButtons";
import { pressCue, registerShell, watchShortcuts } from "./shortcuts";
import { claimedSearch, searchFirstFor, toggleActivities, useCoreShell } from "./state";
import { setVideoCheck } from "./overVideo";
import { setShellMeaning } from "./useMeanings";
import { startTalking, VoicePanel } from "./VoicePanel";
import { HomeStrip } from "./HomeStrip"; // Core 3.0.0: what the buttons do while Home is held
import { ShortcutList } from "./ShortcutList";
import { watchBatteries } from "../pads/batteryWatch"; // Core 3.1.0 (A4): Home + L3, every shortcut in one sheet

type Section = "home" | "settings";

const MAX_STEPS = 400;
const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:shell] ${line}`)).catch(() => {}); };
const MAX_JUMP_MS = 450;

/** What's focused now, roughly: enough to tell when a move changed nothing. */
// Core 3.4.0 (code check N0354): the focused elements themselves are compared too, not only where they sit, so rows of
// the same height scrolled to the same edge still count as a move and L2/R2 reach the end of a long list.
const focusedElements = new WeakMap<Element, number>();
let nextElementId = 1;
function elementId(el: Element) {
  let id = focusedElements.get(el);
  if (!id) { id = nextElementId++; focusedElements.set(el, id); }
  return id;
}
function focusSignature() {
  const focused = [...document.querySelectorAll(".is-focused, [data-focused='true'], [aria-selected='true']")];
  return [document.activeElement, ...focused].map((el) => {
    if (!el || el === document.body) return "";
    const box = el.getBoundingClientRect();
    return `${el.tagName}#${elementId(el)}:${Math.round(box.top)}:${Math.round(box.left)}`;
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

export function CoreControls({ available, booting, fullScreenVideo, dashboard, orbitAvailable, view, shellShortcuts, navigationOpen,
  navigationClosing, openNavigation, closeNavigation, goTo }: {
  /** Core can take the shell's buttons: loaded, past setup and the welcome, nothing launching, no text being typed. Since
   *  2.5.0 also over the Control Center, the window manager, a dialog or a call. */
  available: boolean;
  /** 2.5.0: boot, setup, the update screen, the welcome, a launch (his exception: L3 and R3 stay with them). */
  booting: boolean;
  /** 2.5.0: Aster's full-screen cinema player is up (his exception). */
  fullScreenVideo: boolean;
  /** 2.5.0: the window manager (hold Home) is open. */
  dashboard: boolean;
  /** 2.5.0: Orbit can open now (App's openNavigation answers to the same). */
  orbitAvailable: boolean;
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
  const latest = useRef({ goTo, openNavigation, closeNavigation, navigationOpen, view, available, shellShortcuts, booting, fullScreenVideo,
    dashboard, orbitAvailable, core });
  latest.current = { goTo, openNavigation, closeNavigation, navigationOpen, view, available, shellShortcuts, booting, fullScreenVideo,
    dashboard, orbitAvailable, core };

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
    // Core 3.0.0: a tap of Select opens Jarvis's page (the For You tab, his hub since 2.5.0).
    const jarvisPage = () => {
      if (!ready()) return;
      if (latest.current.navigationOpen) latest.current.closeNavigation();
      useStore.setState({ view: "tonight", overlay: null, detailsId: null, gameMenu: null });
    };
    registerShell({ orbit, home, activities, activitiesPage, jarvis: () => startTalking("view"), jarvisPage, search: () => openCoreSearch(latest.current.view),
      settings: () => { if (ready()) latest.current.goTo("settings"); } });
    setShellMeaning("jarvis", () => { startTalking("view"); });
    setVideoCheck(() => latest.current.fullScreenVideo);
    watchShortcuts();
    watchBatteries(); // Core 3.1.0 (A3): pad kinds for the battery chips, and the notices at 15% and 5%
  }, [core]);

  // 2.5.0: L3 and R3 from every screen (./shellButtons.ts, ahead of every layer in input.ts).
  useEffect(() => {
    const now = () => latest.current;
    installShellButtons({
      l3: {
        tap: () => {
          if (now().navigationOpen) { now().closeNavigation(); return true; }
          if (!now().available || !now().orbitAvailable) return false;
          now().openNavigation();
          return true;
        },
        hold: () => latest.current.goTo("home"),
      },
      r3: {
        tap: () => {
          if (!now().available || !now().core) return false;
          if (now().navigationOpen) now().closeNavigation();
          toggleActivities();
          return true;
        },
        hold: () => { if (!now().available || !now().core) return; if (now().navigationOpen) now().closeNavigation(); openActivitiesPage(); },
      },
      booting: () => now().booting,
      fullScreenVideo: () => now().fullScreenVideo,
      dashboard: () => now().dashboard,
      orbitOpen: () => now().navigationOpen,
      ready: () => now().available,
      where: () => now().view,
    });
    return () => installShellButtons(undefined);
  }, []);

  // Y: Core's one search, at once on the press (3.0.0: hold Y went away, Select is Jarvis). Core 3.0.0 (review B3): pages that
  // have their own search get Y first: Core's Y sits under every page (Layer.page and up) and over the tab's own (Aster's
  // Layer.shortcuts), and a page that claims Y on all its tabs (state.ts claimSearch) gets it here. Over Orbit it closes
  // Orbit first, ranked with Orbit.
  const searchNow = () => {
    const claimed = claimedSearch();
    if (claimed) { log("Y -> the page's own search"); claimed(); return; }
    if (latest.current.navigationOpen) latest.current.closeNavigation();
    openCoreSearch(latest.current.view);
  };
  const ySearch = (action: string, repeat: boolean) => {
    if (action !== "y" && action !== "search") return false;
    if (repeat) return "silent" as const;
    const state = useStore.getState();
    if (!core || state.overlay || !navigationOpen && topPriority() >= Layer.overlay) return false;
    // A screen that still gives Y a job of its own (Install on a RomM game) keeps it until its slice moves it to X.
    const said = coreTopHintLabel("y");
    if (said && !/search|jarvis/i.test(said)) return false;
    pressCue("y");
    searchNow();
    return "silent" as const;
  };
  useInput((action, repeat) => ySearch(action, repeat), Layer.update - 3, available && navigationOpen, undefined, undefined, true);
  useInput((action, repeat) => ySearch(action, repeat), Layer.shortcuts + 0.5, available && !navigationOpen, undefined, undefined, true);

  // L2/R2, last of all: only a screen that has no use of its own for them gets here.
  useInput((action, repeat) => {
    if (action !== "lt" && action !== "rt") return false;
    if (view === "home") return false; // Home's rail and hero aren't a list
    if (repeat) return "silent";
    if (!jumpToEnd(action === "lt" ? "up" : "down")) return false;
    sound.move();
    return "silent";
  }, Layer.base + 1, available, undefined, undefined, true);

  return <><VoicePanel /><HomeStrip /><ShortcutList /></>;
}
