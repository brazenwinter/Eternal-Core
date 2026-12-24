// Core 2.5.0: L3 (Orbit, hold Home) and R3 (Activities, hold its page) from every screen. His rule, 22 Dec: "Orbit and
// activities should be openable from ALL pages". Review: tour24/review-signed.md, "The rule: Orbit and Activities from
// every page" (signed off 22 Dec 6:25 PM ET).
//
// One place: input.ts hands L3 and R3 here before any screen sees them (setCoreShellButtons), so no page, dialog or layer
// can swallow them again. Only his exceptions keep them (map.ts SHELL_BUTTON_KEEPERS): typing, full-screen video, Core
// Control's button tester, and boot, setup and the launch animation. Then the press goes to the screens as before.
//
// Where the press came from decides the step before:
//   the Control Center over a game (its own popup)  closes it and brings Core's window forward, then Orbit or Activities;
//   the Control Center in Core's window             L3 closes it and opens Orbit; R3 opens the Activities drop over it;
//   picture in picture's 85% view                   shrinks the video to its corner first;
//   any screen ranked above Orbit or the drop        (a dialog, the music stage, the window manager) lifts them over it
//                                                   (input.ts coreLiftNext), and B goes back to where he was.
// The log says "L3 → Orbit (from <screen>)", or "R3 kept by typing".
import { useEffect } from "react";
import { coreLiftCancel, coreLiftNext, coreTypingNow, Layer, setCoreShellButtons, topPriority, type Handler } from "../../input";
import { controlCenterChild } from "../../controlCenterWindow";
import { homeIntroPlaying } from "../../homeIntro";
import { useMusic } from "../../music";
import { useStore } from "../../store";
import { pipBig, setBig } from "../media/pipPlayer";
import { coreMarksOn } from "../shell/marks";
import { pressOrHold, pressWatched } from "./hold";
import { closeControlCenter } from "./home";
import { KEEPER_WORDS, shellButtonKeeper, type ShellKeeper } from "./map";
import { openOverVideo } from "./overVideo";
import { useCoreShell } from "./state";

type Origin = Parameters<Handler>[3];

/** The ranks Orbit (components/SectionNavigation.tsx) and the Activities drop (shell/CoreActivities.tsx) take input at. */
export const ORBIT_PRIORITY = Layer.update - 3;
export const ACTIVITIES_PRIORITY = Layer.modal + 3;

/** What CoreControls (which holds App's navigation) gives the hook. A tap answers false when it couldn't act now. */
export type ShellButtonsEnv = {
  l3: { tap: () => boolean; hold: () => void };
  r3: { tap: () => boolean; hold: () => void };
  /** Boot, setup, the update screen, the welcome, Warp's launch, emulation loading (App). */
  booting: () => boolean;
  /** Aster's own full-screen cinema player (App). */
  fullScreenVideo: () => boolean;
  /** The window manager (hold Home) is open. */
  dashboard: () => boolean;
  /** Orbit is open now. */
  orbitOpen: () => boolean;
  /** The shell can take its buttons (past boot, nothing typed); Orbit or Activities waits for it after a step aside. */
  ready: () => boolean;
  /** The screen in front, for the log. */
  where: () => string;
};

let env: ShellButtonsEnv | undefined;
const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:shell] ${line}`)).catch(() => {}); };

// ---- His exceptions ------------------------------------------------------------------------------------------------------

const kept = new Map<object, ShellKeeper>();
/** A screen that is one of his exceptions keeps L3 and R3 while it's up (call the answer to give them back). */
export function keepShellButtons(scope: ShellKeeper): () => void {
  const token = {};
  kept.set(token, scope);
  return () => { kept.delete(token); };
}
/** The same, for a React screen. */
export function useKeepShellButtons(scope: ShellKeeper, active = true) {
  useEffect(() => (active ? keepShellButtons(scope) : undefined), [scope, active]);
}

/** Who keeps L3 and R3 right now, or undefined when they go to Orbit and Activities. */
export function shellKeeperNow(): ShellKeeper | undefined {
  const registered = new Set(kept.values());
  const on = (selector: string) => typeof document !== "undefined" && !!document.querySelector(selector);
  return shellButtonKeeper({
    textEntry: registered.has("textEntry") || coreTypingNow(),
    // Core Control's Check a controller page (src/eternal/control/check/CheckPage.tsx, 3.0.0; was the tester) reads every button by design.
    tester: registered.has("tester") || on(".core-ctl-tester"),
    // Warp's close cover (motion/warp.tsx) and Home's intro are short and between screens.
    boot: registered.has("boot") || !!env?.booting() || homeIntroPlaying() || on(".core-warp-close"),
  });
}

// ---- Where the press came from -------------------------------------------------------------------------------------------

type From = { name: string; step: "ccGame" | "cc" | "pip" | "none" };

function whereFrom(): From {
  const { overlay } = useStore.getState();
  if (overlay === "menu" && controlCenterChild()) return { name: "the Control Center over a game", step: "ccGame" };
  if (env?.dashboard()) return { name: "the window manager", step: "none" };
  if (overlay === "menu") return { name: "the Control Center", step: "cc" };
  if (pipBig()) return { name: "picture in picture's 85% view", step: "pip" };
  if (useMusic.getState().fullscreen) return { name: "the music stage", step: "none" };
  const top = topPriority();
  const { detailsId } = useStore.getState();
  const screen = overlay ? `${overlay}` : `${env?.where() ?? "a screen"}${detailsId ? ", a game's page" : ""}`;
  return { name: top > ORBIT_PRIORITY ? `${screen}, under a dialog (layer ${top})` : screen, step: "none" };
}

/** The Activities drop is out and not already rolling up (shell/CoreActivities.tsx draws it and reports `dropOpen`). One
 *  check for the two 3.1.0 slices that each logged the close (motion read the page, controls read the store). */
const activitiesDropOpen = () => typeof document !== "undefined"
  && (!!document.querySelector(".core-activity-drop:not(.is-closing)") || (!!useCoreShell.getState().dropOpen && !document.querySelector(".core-activity-drop.is-closing")));

/** Waits (up to `ms`) until `ready` answers true; true when it did. */
function until(ready: () => boolean, ms = 1500): Promise<boolean> {
  const started = performance.now();
  return new Promise((done) => {
    const tick = () => {
      if (ready()) { done(true); return; }
      if (performance.now() - started > ms) { done(false); return; }
      window.setTimeout(tick, 40);
    };
    tick();
  });
}

const words = (action: "l3" | "r3", held: boolean) =>
  `${action.toUpperCase()}${held ? " held" : ""} → ${action === "l3" ? (held ? "Home" : "Orbit") : (held ? "all activities" : "Activities")}`;

async function act(action: "l3" | "r3", held: boolean, from: From) {
  const shell = env;
  if (!shell) return;
  const line = words(action, held);
  // Core 3.0.0 (Q1): over a playing full-screen video, the video moves into the Player widget first (overVideo.ts).
  // A held L3 or R3 opens a Core page (Home, all activities): that page counts as a screen up over the video (join fix).
  if (shell.fullScreenVideo()) openOverVideo(line, { page: held });
  // L3 with Orbit open closes it, wherever Orbit was opened from.
  if (action === "l3" && !held && shell.orbitOpen()) { shell.l3.tap(); log("L3 → Orbit closed"); return; }
  // Core 3.1.0 (3.0.0 tour: "closing the drop with R3 is logged as an open"): R3 with the Activities drop open closes it,
  // and says so. It lifts nothing (3.0.0 lifted the next layer over the drop itself, "lifted over layer 43").
  if (action === "r3" && !held && activitiesDropOpen()) {
    useCoreShell.setState({ activitiesIntent: "close" });
    const done = shell.r3.tap();
    if (!done) useCoreShell.setState({ activitiesIntent: undefined });
    log(`R3 → Activities closed${done ? "" : ": not now"}`);
    return;
  }
  // Core 3.2.0 (tour P5, "bug still there"): from Search, R3 opened the drop over it, then the Search layer went and the
  // drop with it, so the next R3 opened it again and only the third closed it (his log, 1798102652-656). Search steps
  // aside first, as the Control Center does, so one press opens and the next closes.
  if (action === "r3" && !held && useStore.getState().overlay === "search") {
    useStore.setState({ overlay: null });
    await until(() => useStore.getState().overlay !== "search" && shell.ready(), 600);
  }
  const overDrop = action === "r3" && !held && from.step === "cc"; // the drop opens over the Control Center
  if (from.step === "ccGame") {
    closeControlCenter(true);
    if (!await until(() => useStore.getState().overlay !== "menu" && !controlCenterChild() && shell.ready())) {
      log(`${line} (from ${from.name}): Core's window didn't come forward in time`);
      return;
    }
  } else if (from.step === "cc" && !overDrop) {
    closeControlCenter(false);
    await until(() => useStore.getState().overlay !== "menu" && shell.ready(), 900);
  } else if (from.step === "pip") {
    await setBig(false).catch(() => undefined);
  }
  // Orbit and the drop open over whatever still ranks above them (a dialog, the stage, the window manager).
  const base = action === "l3" ? ORBIT_PRIORITY : ACTIVITIES_PRIORITY;
  const lifted = held ? 0 : coreLiftNext(base);
  const lift = lifted ? `, lifted over layer ${base + lifted - 1}` : "";
  if (held) {
    shell[action].hold();
    log(`${line} (from ${from.name})`);
    return;
  }
  if (action === "r3") useCoreShell.setState({ activitiesIntent: "open" });
  const done = shell[action].tap();
  if (!done) { coreLiftCancel(); if (action === "r3") useCoreShell.setState({ activitiesIntent: undefined }); }
  log(`${line} (from ${from.name})${lift}${done ? "" : ": not now"}`);
}

/** input.ts asks this first for every L3 and R3: true when the shell took it (no screen hears it). */
export function shellButtons(action: "l3" | "r3", repeat: boolean, phase: "press" | "release" | undefined, origin: Origin): boolean {
  if (!env) return false;
  // Aster mode keeps Aster's own R3 (its Activities panel, components/Activities.tsx).
  if (action === "r3" && !coreMarksOn()) return false;
  const keeper = shellKeeperNow();
  if (keeper) {
    if (!repeat && phase !== "release") log(`${action.toUpperCase()} kept by ${KEEPER_WORDS[keeper]}`);
    return false;
  }
  if (repeat || phase === "release") return true;
  if (pressWatched(action)) return true;
  const from = whereFrom();
  // Core 3.2.0 (tour P5): R3 opens the drop on the press, not when the thumb comes up (3.1.0 began 150-167 ms late,
  // press_ms in his Motion check). A hold still opens all activities: the drop is its first step, and the page takes
  // over from it. With the drop open, R3 still waits for the release, so a hold there opens all of them instead.
  const early = action === "r3" && !activitiesDropOpen();
  if (early) void act(action, false, from);
  pressOrHold(action, origin, {
    tap: () => { if (!early) void act(action, false, from); },
    hold: () => { void act(action, true, early ? whereFrom() : from); },
    where: `${action.toUpperCase()} (shell)`,
  });
  return true;
}

/** CoreControls installs the hook once it holds App's navigation; undefined takes it away. */
export function installShellButtons(next: ShellButtonsEnv | undefined) {
  env = next;
  setCoreShellButtons(next ? shellButtons : undefined);
}
