// The Wii Remote on a DolphinBar in mode 4 (src-tauri/src/eternal/wiimote.rs reads it). Its buttons
// become Aster's own input actions: D-pad to move, A to select, B to go back, Home for Core (the
// Control Center), plus for Start. Held D-pad directions repeat like a pad's.
// Core 2.3.0 (the controls map's stand-ins, map.ts STAND_INS): 1 is X (options), 2 is Y (search; held 0.6 s, Jarvis).
// Minus is View: tapped alone it is L3 (Orbit), held alone Home; held with another button it is a shortcut (− + ↑
// Activities, − + ← / → L1 / R1, − + A a screenshot, ../controls/shortcuts.ts).
import { create } from "zustand";
import { isTauri } from "../../api";
import { dispatch, type Action } from "../../input";
import { HOLD_MS, TAP_LIMIT_MS } from "../controls/map";
import { chordEvent, runShell } from "../controls/shortcuts";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";

export type WiimoteStatus = "off" | "searching" | "connected" | "dolphin";
/** Core 2.4.0: one remote on the DolphinBar that answers: its slot (1 to 4), battery (0 to 100) and Nunchuk. */
export type WiimoteRemote = { slot: number; battery: number | null; nunchuk: boolean };
type WiimoteState = { status: WiimoteStatus; remotes: WiimoteRemote[] };
export const useWiimote = create<{ status: WiimoteStatus; remotes: WiimoteRemote[]; pressed: Action[] }>(() => ({ status: "off", remotes: [], pressed: [] }));

function applyState(next: WiimoteState) {
  const now = useWiimote.getState();
  if (now.status === next.status && JSON.stringify(now.remotes) === JSON.stringify(next.remotes)) return;
  // Core 3.4.0 (N0366, N1375): a remote that went away (battery, switched off, passed to Dolphin) lets go of every button.
  const left = now.status === "connected" && next.status !== "connected";
  const dropped = now.remotes.some((remote) => !(next.remotes ?? []).some((other) => other.slot === remote.slot));
  if (left || dropped) releaseAll();
  useWiimote.setState({ status: next.status, remotes: next.remotes ?? [] });
}

/** N0366, N1375: every held button let go at once, with nothing sent to the screen (no repeat, no shortcut, no Jarvis). */
function releaseAll() {
  for (const timer of timers.values()) window.clearTimeout(timer);
  timers.clear();
  if (minus) window.clearTimeout(minus.timer);
  if (two) window.clearTimeout(two.timer);
  if (homeDown) window.clearTimeout(homeDown.timer);
  minus = null;
  two = null;
  homeDown = null;
  chordKeep.clear();
  if (useWiimote.getState().pressed.length) useWiimote.setState({ pressed: [] });
}

const REPEATS = new Set<Action>(["up", "down", "left", "right"]);
const timers = new Map<Action, number>();

/** Minus held: when, whether another button joined it (a shortcut), whether its hold (Home) fired. */
let minus: { since: number; chord: boolean; fired: boolean; timer: number; held: Set<Action> } | null = null;
/** 2 held: tap is search on release, hold is Jarvis. */
let two: { since: number; fired: boolean; timer: number } | null = null;
/** Buttons pressed as part of a minus chord: their release is the chord's, never a screen's. */
const chordKeep = new Set<Action>();

/** Core 3.1.0 (A4): Home held with + held 0.6 s opens every shortcut (the remote has no stick to click). Home alone opens the
 *  Control Center as it's let go, as on every other pad. */
let homeDown: { chord: boolean; timer: number } | null = null;

function press(action: Action, pressed: boolean) {
  useWiimote.setState((s) => ({ pressed: pressed ? [...s.pressed.filter((a) => a !== action), action] : s.pressed.filter((a) => a !== action) }));
  window.clearTimeout(timers.get(action));
  timers.delete(action);
  if (action === "home") {
    if (pressed) { homeDown = { chord: false, timer: 0 }; return; }
    const entry = homeDown;
    homeDown = null;
    if (entry) window.clearTimeout(entry.timer);
    if (!entry?.chord) dispatch("home");
    return;
  }
  if (homeDown && action === "menu") {
    const entry = homeDown;
    entry.chord = true;
    window.clearTimeout(entry.timer);
    if (pressed) entry.timer = window.setTimeout(() => {
      if (homeDown !== entry) return;
      void import("../controls/ShortcutList").then(({ toggleShortcutList }) => toggleShortcutList("wiimote", "core"));
    }, HOLD_MS);
    return;
  }
  if (action === "view") {
    if (pressed) {
      const entry = { since: performance.now(), chord: false, fired: false, timer: 0, held: new Set<Action>() };
      entry.timer = window.setTimeout(() => { if (minus === entry && !entry.chord) { entry.fired = true; runShell("home"); } }, HOLD_MS);
      minus = entry;
      return;
    }
    const entry = minus;
    minus = null;
    if (!entry) return;
    window.clearTimeout(entry.timer);
    if (entry.chord) chordEvent("end", undefined, [...entry.held], true);
    else if (!entry.fired && performance.now() - entry.since <= TAP_LIMIT_MS) dispatch("l3");
    return;
  }
  if (minus) {
    minus.chord = true;
    if (pressed) { minus.held.add(action); chordKeep.add(action); chordEvent("press", action, [...minus.held], true); }
    else { minus.held.delete(action); chordKeep.delete(action); chordEvent("release", action, [...minus.held], true); }
    return;
  }
  if (chordKeep.has(action)) { if (!pressed) chordKeep.delete(action); return; }
  if (action === "y") {
    if (pressed) {
      const entry = { since: performance.now(), fired: false, timer: 0 };
      entry.timer = window.setTimeout(() => {
        if (two !== entry) return;
        entry.fired = true;
        // Jarvis listens while 2 stays down (the remote's presses never reach input.ts's held buttons).
        void import("../controls/VoicePanel").then(({ startTalking }) => startTalking(() => useWiimote.getState().pressed.includes("y")));
      }, HOLD_MS);
      two = entry;
      return;
    }
    const entry = two;
    two = null;
    if (!entry) return;
    window.clearTimeout(entry.timer);
    if (!entry.fired && performance.now() - entry.since <= TAP_LIMIT_MS) dispatch("y");
    return;
  }
  if (!pressed) return;
  dispatch(action);
  if (!REPEATS.has(action)) return;
  const again = (delay: number) => timers.set(action, window.setTimeout(() => {
    dispatch(action, true);
    again(110);
  }, delay));
  again(420);
}

let enabled: boolean | null = null;
let pointer: boolean | null = null;
function follow() {
  const prefs = eternalSettings();
  // Core 1.4.0: the IR pointer's switch first, so a remote found next is set up the right way.
  if (prefs.wiimotePointer !== pointer) {
    pointer = prefs.wiimotePointer;
    void core("wiimote_pointer", { enabled: pointer }).catch((error) => console.warn("[core] wii remote pointer", error));
  }
  const next = prefs.wiimote;
  if (next === enabled) return;
  enabled = next;
  if (!next) releaseAll(); // N1375: switched off in Settings
  void core("wiimote_enable", { enabled: next }).catch((error) => console.warn("[core] wii remote", error));
}

async function pollStatus() {
  if (document.hidden) return;
  try { applyState(await core<WiimoteState>("wiimote_status")); } catch { /* not in the app */ }
}

export function watchWiimote() {
  if (!isTauri) return;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ action: Action; pressed: boolean }>("core-wiimote",
    ({ payload }) => press(payload.action, payload.pressed)));
  // Core 2.4.0: a remote turned on or off on the bar shows at once (Rust drops a silent one within 5 s).
  void import("@tauri-apps/api/event").then(({ listen }) => listen<WiimoteState>("core-wiimote-remotes", ({ payload }) => applyState(payload)));
  follow();
  useStore.subscribe(follow);
  window.setInterval(() => void pollStatus(), 4000);
}
