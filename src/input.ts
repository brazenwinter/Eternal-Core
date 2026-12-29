import { HOME_BUTTONS, chordOwnsInput, homeButtonsDown, homeShortcutIndex } from "./homeShortcut";
import { useSurfaceSuspended } from "./surface";
// Gamepad + keyboard input, routed to a priority stack of handlers.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { keepSoundAwake, pointerFeedback, prepareControlFeedback, setCueHook, sound, soundRevision } from "./sound";
import { showPointerRipple } from "./pointerRipple";
import { coreNavigated } from "./eternal/shell/moon"; // Core
import { newPress, padSignature } from "./eternal/controls/rawPress"; // Core 3.2.0: any press at all (rawIdleFor)
import { coreCaptureButton, corePipChord } from "./eternal/media/inputHooks"; // Core 1.4.0: capture button; picture in picture (Ctrl + Shift + P; 3.0.0: the pad's is Home + Start, read in Rust)
import { homeIntroPlaying } from "./homeIntro";
import { focusedLevel, horizontalRepeater, type HorizontalMove } from "./rightStick";
import { lean } from "./coverLife";
import { browserPadProfile, genericPad, nativePadProfile, type NativePad, type NativePadState, type PadProfile } from "./padProfiles";
import { claimPad, initialPadOwnership, onlyRealPad, PAD_HANDOFF_MS, settlePadClaim, type PadClaim, type PadOwnership } from "./padOwnership";

export type Action =
  | "up" | "down" | "left" | "right"
  | "a" | "b" | "x" | "y"
  | "lb" | "rb" | "lt" | "rt"
  | "menu" | "home" | "view" | "search" | "r3" | "l3";

/**
 * Return `false` to let a lower layer handle the action, `"edge"` when movement hit a
 * boundary, `"silent"` to skip the UI sound; anything else counts as handled.
 */
export type Result = void | boolean | "edge" | "silent";
export type PadPhase = "press" | "release";
export type Handler = (action: Action, repeat: boolean, phase: PadPhase | undefined, origin: InputOrigin, key?: string, viewPadId?: number) => Result;
type PadRepeat = (action: Action) => boolean;
type VerticalStick = (value: number, seconds: number) => void;
type PositionStick = (x: number, y: number, seconds: number) => void;

/** Base shell < view < page (details) < overlay (menus, search, launch). */
export const Layer = { base: 0, view: 10, shortcuts: 19, page: 20, overlay: 30, setup: 35, modal: 40, update: 50 } as const;

interface Entry {
  seq: number;
  priority: number;
  ref: { current: Handler };
  repeatPad: { current: PadRepeat | undefined };
  verticalStick: { current: VerticalStick | undefined };
  positionStick?: { current: PositionStick | undefined };
  /** Handles one button and lets the rest through (the shell's View): it never owns the screen. */
  passThrough: boolean;
  /** Core 2.5.0: raised above the screen that was in front when the shell opened Orbit or Activities over it (coreLiftNext). */
  lift?: number;
}

let seq = 0;
const entries: Entry[] = [];
const listeners = new Set<() => void>();
const textEntries = new Set<{ passHome: boolean }>();
export const textEntryActive = () => textEntries.size > 0;
export const textEntryBlocksHome = () => [...textEntries].some(({ passHome }) => !passHome);

export function useTextEntryActive() {
  return useSyncExternalStore(onLayersChange, textEntryActive);
}

export function useTextEntry(passHome = false) {
  const suspended = useSurfaceSuspended();
  useLayoutEffect(() => {
    if (suspended) return;
    const entry = { passHome };
    textEntries.add(entry);
    listeners.forEach((listen) => listen());
    return () => {
      textEntries.delete(entry);
      listeners.forEach((listen) => listen());
    };
  }, [passHome, suspended]);
}

// Andrea, 10 Dec (E58): the shell's View layer sits above every screen but only takes View. Counting it as the
// top layer stopped the launch-window editor reading the left stick, so pass-through layers are skipped here.
export function topPriority(): number {
  return entries.reduce((m, e) => e.passThrough ? m : Math.max(m, rankOf(e)), -1);
}
/** Core 2.5.0: where a layer really ranks: its priority, plus any lift the shell gave it (coreLiftNext). */
const rankOf = (entry: Entry) => entry.priority + (entry.lift ?? 0);

// ---- Core 2.5.0: L3 and R3 from every screen (his rule, 22 Dec: "Orbit and activities should be openable from ALL pages") ----
// The shell's hook (src/eternal/controls/shellButtons.ts) hears L3 and R3 before any screen does, so no page, dialog or layer
// can swallow them. It answers false only for his exceptions (typing, full-screen video, Core Control's button tester, boot,
// setup and the launch animation), and then the press goes to the screens as before.
type CoreShellButtons = (action: "l3" | "r3", repeat: boolean, phase: PadPhase | undefined, origin: InputOrigin) => boolean;
let coreShellButtons: CoreShellButtons | undefined;
export function setCoreShellButtons(hook: CoreShellButtons | undefined) { coreShellButtons = hook; }
/** Core 2.5.0: Orbit (or Activities) opened over a screen that ranks above it (a dialog, the music stage, the Control
 *  Center) would open behind that screen's buttons. The next layer registered at `priority` within `ms`, and anything it
 *  opens in turn (priority up to 10 above it), is routed as if it sat just above what's in front now, until it closes.
 *  Answers how far it will be lifted (0: nothing ranks above it, no lift needed). */
let coreLift: { base: number; delta: number; until: number; anchor?: Entry } | undefined;
export function coreLiftNext(priority: number, ms = 1500): number {
  const above = topPriority();
  if (above < priority) { coreLift = undefined; return 0; }
  coreLift = { base: priority, delta: above + 1 - priority, until: performance.now() + ms };
  return coreLift.delta;
}
/** Core 2.5.0: the lift asked for isn't wanted after all (Orbit or the drop didn't open). */
export function coreLiftCancel() { if (!coreLift?.anchor) coreLift = undefined; }
function liftOnRegister(entry: Entry) {
  const lift = coreLift;
  if (!lift || entry.passThrough) return;
  if (!lift.anchor && performance.now() > lift.until) { coreLift = undefined; return; }
  if (entry.priority < lift.base || entry.priority >= lift.base + 10) return;
  if (!lift.anchor && entry.priority !== lift.base) return;
  entry.lift = lift.delta;
  lift.anchor ??= entry;
}
function liftOnUnregister(entry: Entry) {
  if (coreLift?.anchor === entry) coreLift = undefined;
}
/** Core 2.5.0: a text field has the keys (typing keeps L3 and R3: the keyboard's Caps Lock, a field's own use). */
export const coreTypingNow = () => textEntryActive() || focusedEditableField();

export function onLayersChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function focusedEditableField() {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || field.closest("[inert], [hidden], [aria-hidden=true]")) return false;
  if (field instanceof HTMLTextAreaElement) return !field.disabled && !field.readOnly;
  if (field instanceof HTMLInputElement) {
    return !field.disabled && !field.readOnly && !field.hasAttribute("data-aster-navigation") &&
      /^(text|search|email|password|tel|url|number)$/.test(field.type);
  }
  return field.isContentEditable;
}

export function screensaverInputBlocked() {
  return textEntryActive() || topPriority() >= Layer.overlay || focusedEditableField();
}

function subscribeScreensaverInput(notify: () => void) {
  const off = onLayersChange(notify);
  let active = true;
  // focusout precedes the replacement focus. Read activeElement after both have settled.
  const changed = () => queueMicrotask(() => { if (active) notify(); });
  document.addEventListener("focusin", changed);
  document.addEventListener("focusout", changed);
  return () => {
    active = false;
    off();
    document.removeEventListener("focusin", changed);
    document.removeEventListener("focusout", changed);
  };
}

export function useScreensaverInputBlocked() {
  return useSyncExternalStore(subscribeScreensaverInput, screensaverInputBlocked);
}

export function useInput(handler: Handler, priority: number, active = true, padRepeat?: PadRepeat, analog?: VerticalStick | { position: PositionStick },
  passThrough = false) {
  const suspended = useSurfaceSuspended();
  active = active && !suspended;
  const ref = useRef(handler);
  const repeatPad = useRef(padRepeat);
  const verticalStick = typeof analog === "function" ? analog : undefined;
  const position = typeof analog === "object" ? analog.position : undefined;
  const stick = useRef(verticalStick);
  const positionStick = useRef(position);
  ref.current = handler;
  repeatPad.current = padRepeat;
  stick.current = verticalStick;
  positionStick.current = position;
  useEffect(() => {
    if (!active) return;
    const entry: Entry = { seq: ++seq, priority, ref, repeatPad, verticalStick: stick, positionStick, passThrough };
    liftOnRegister(entry); // Core 2.5.0
    entries.push(entry);
    listeners.forEach((l) => l());
    return () => {
      entries.splice(entries.indexOf(entry), 1);
      liftOnUnregister(entry); // Core 2.5.0
      listeners.forEach((l) => l());
    };
  }, [active, priority, passThrough]);
}

const SOUND_FOR: Partial<Record<Action, keyof typeof sound>> = {
  up: "move", down: "move", left: "move", right: "move",
  a: "select", b: "back", lb: "tab", rb: "tab", lt: "tab", rt: "tab",
  menu: "open", view: "open", search: "open", r3: "open",
};

let lastInput = Date.now();
let wake: () => boolean = () => false;

/** Milliseconds since the player last did anything: buttons, keys, touch, mouse. */
export const idleFor = () => Date.now() - lastInput;
/** Core 3.2.0 (Ways to watch's countdown): like idleFor, but counting every press of anything at all, whatever it did or
 *  whichever screen took it: any pad button or stick moved (rawPress.ts), any key, a mouse click or wheel. */
let lastRawInput = 0;
const rawPads = new Map<number, number>();
export const rawIdleFor = () => Date.now() - Math.max(lastInput, lastRawInput);
function noteRawPad(pad: { index: number; buttons: readonly ({ pressed?: boolean } | undefined)[]; axes: readonly number[] }) {
  const now = padSignature(pad.buttons, pad.axes);
  if (newPress(rawPads.get(pad.index) ?? 0, now)) lastRawInput = Date.now();
  rawPads.set(pad.index, now);
}

const markActivity = () => {
  lastInput = Date.now();
  keepSoundAwake();
};

/** Called before routing any input; returning true swallows it (e.g. to wake the screen). */
export function setWakeHandler(fn: () => boolean) {
  wake = fn;
}

type InputOrigin = "interface" | "browserPad" | "nativePad";

let onHome = () => {};
/** Core 2.0.0 (src/eternal/controls/home.ts): told of every Home press; true when it was the second of a double press
 *  and Core has acted on it. `presented`: the native side already opened the panel over a game. */
let coreHomePress: ((presented: boolean) => boolean) | undefined;
export function setCoreHomePress(handler: (presented: boolean) => boolean) { coreHomePress = handler; }
/** Core 2.3.0 (controls map, his 22 Dec: "Hold select for settings can go away too"): View (Select) is only the shortcut
 *  key. Alone it does nothing, except on a pad with no stick to click, where it stands in for L3 (tap Orbit, hold Home):
 *  `coreViewAlone` answers true for such a pad ("tap": send L3 instead of View; "hold": Home, done by the handler).
 *  View + another button is a shortcut: `coreChord` is told of every button that joins or leaves a held View (the
 *  buttons are never routed to a screen), and once more with phase "end" when View is let go. src/eternal/controls/shortcuts.ts. */
type CorePadRef = { native?: NativePad; id?: string };
/** Core 2.5.0: "talk": View held alone CORE_VIEW_TALK_MS on Core's main page (true: Jarvis listens until it's let go);
 *  "joined": a button (`button`) joined a View that is talking, outside the chords coreChord hears (Start: picture in picture). */
type CoreViewPhase = "tap" | "hold" | "talk" | "joined";
let coreViewAlone: ((pad: CorePadRef, phase: CoreViewPhase, button?: ChordInput) => boolean) | undefined;
export function setCoreViewAlone(handler: (pad: CorePadRef, phase: CoreViewPhase, button?: ChordInput) => boolean) { coreViewAlone = handler; }
export type CoreChordPhase = "press" | "release" | "end";
/** Back buttons some pads have (Steam Controller L4/L5/R4/R5, 8BitDo's P1/P2 read as the same paddles), read from SDL. */
export type SpareButton = "l4" | "l5" | "r4" | "r5";
export type ChordInput = Action | SpareButton;
/** `withView`: the buttons are held with View (a chord); false: a spare button pressed on its own. */
type CoreChord = (pad: CorePadRef, phase: CoreChordPhase, button: ChordInput | undefined, held: readonly ChordInput[], withView: boolean) => void;
let coreChord: CoreChord | undefined;
export function setCoreChord(handler: CoreChord) { coreChord = handler; }
const CORE_VIEW_ALONE_HOLD_MS = 600; // the map's HOLD_MS (src/eternal/controls/map.ts)
const CORE_VIEW_TALK_MS = 600; // Core 3.0.0: the map's SELECT_TALK_MS (its HOLD_MS), Select held for Jarvis (his map: "Hold on its own, 0.6 seconds")

export function setHomeHandler(handler: () => void) {
  onHome = handler;
}

/** Andrea, 14 Dec: on a DualSense the haptics follow the interface sounds, on the side the focus moved to. */
const HAPTIC_CUES: Partial<Record<Action, string>> = {
  left: "left", right: "right", up: "up", down: "down", lb: "tabLeft", lt: "tabLeft", rb: "tabRight", rt: "tabRight",
  // Andrea, 14 Dec: «prende solo i pulsanti di movimento, tutto il resto aptici zero».
  a: "select", b: "back", x: "press", y: "press", menu: "press", view: "press", search: "press", r3: "press", l3: "press",
};
/** Andrea, 14 Dec: Settings › System has a switch for it, on unless turned off. */
let hapticsOn = true;
export function setPadHaptics(on: boolean) { hapticsOn = on; }
declare module "./types" {
  interface AsterSettings {
    /** Haptic feedback on a DualSense while moving through the interface; on when absent. */
    padHaptics?: boolean;
  }
}
function sendHaptic(cue: string | null | undefined) {
  if (!cue || !hapticsOn || device !== "pad" || padProfile.family !== "playstation" || !("__TAURI_INTERNALS__" in window)) return;
  void import("@tauri-apps/api/core").then(({ invoke }) => invoke("pad_haptic", { direction: cue })).catch(() => {});
}
/** Andrea, 14 Dec: «mancano effetti aptici per un sacco di azioni»: menus that open and close, switches,
 *  a launch, whatever a screen answers with its own sound. The tap follows the sound that played: null
 *  keeps the tap of the button that was pressed (a move has a side, the sound does not). */
const SOUND_CUES: Record<string, string | null> = {
  move: null, tab: null, slider: null, edge: "edge", select: "select", back: "back", success: "success", launch: "launch",
  open: "open", dropdownOpen: "open", dropdownClose: "close", toggleOn: "toggle", toggleOff: "toggle",
  navigationOpen: "menuOpen", activitiesOpen: "menuOpen", navigationClose: "menuClose", activitiesClose: "menuClose",
  erase: "press", caret: "press", note: "press",
};
/** While a press is being routed: the sound it has played so far (undefined: none yet). */
let routed: { cue?: string | null } | null = null;
setCueHook((name) => {
  const cue = SOUND_CUES[name] ?? null;
  if (routed) { if (cue || routed.cue === undefined) routed.cue = cue; }
  // A sound outside a press (a panel the Home button or the touchpad opened, an answer that came later).
  else sendHaptic(cue ?? "press");
});

export function dispatch(action: Action, repeat = false, origin: InputOrigin = "interface", phase?: PadPhase, key?: string, viewPadId?: number) {
  if (inputWindow !== window && inputWindow.document.body?.inert) return;
  // Core: A and B swapped on a Nintendo pad when Settings › Controllers asks for it. Core 3.4.0 (N0614): pad buttons are
  // swapped once in pollFrame (coreSwapAB), before the held map and repeats see them, so not here.
  markActivity();
  const woken = wake();
  if (action === "home") {
    if (textEntryBlocksHome()) return;
    if (origin !== "interface") {
      const now = performance.now();
      // The same physical press reported by the native bridge and by the browser's pad: they can arrive
      // far apart when the interface is busy (a long task holds one of them back), and a second toggle
      // would close the Control Center the first one just opened.
      if (lastPadHome && lastPadHome.origin !== origin && now - lastPadHome.at < SAME_HOME_PRESS) return;
      lastPadHome = { at: now, origin };
    }
    if (coreHomePress?.(false)) return; // Core 2.0.0: press Home twice flips between the game and Core (src/eternal/controls)
    onHome();
    return;
  }
  if (woken) return;
  // Core 2.5.0: L3 and R3 reach the shell (Orbit, Activities) before any screen (setCoreShellButtons).
  if ((action === "l3" || action === "r3") && coreShellButtons?.(action, repeat, phase, origin)) return;
  const feedback = (action === "a" || action === "b") && phase !== "release"
    ? prepareControlFeedback(inputWindow.document.activeElement, action) : undefined;
  const previousCue = soundRevision();
  const heard: { cue?: string | null } = {};
  routed = heard;
  try {
    for (const e of orderedEntries()) {
      const outer = dispatching;
      dispatching = e; // Core 2.4.0: onHoldOwnerLost knows the layer that took the press
      let r: Result;
      try { r = e.ref.current(action, repeat, phase, origin, key, viewPadId); } finally { dispatching = outer; }
      if (r === false) continue;
      if (r === "edge") { sound.edge(); sendHaptic("edge"); }
      else {
        if (feedback && previousCue === soundRevision()) feedback();
        else if (!feedback && r !== "silent" && previousCue === soundRevision()) {
          const s = SOUND_FOR[action];
          if (s) sound[s]();
        }
        // A screen that answers "silent" and plays its own sound is felt too; one that stays quiet is not.
        if (r !== "silent" || heard.cue !== undefined) sendHaptic(heard.cue ?? HAPTIC_CUES[action]);
        coreNavigated(action, repeat); // Core: the Moon follows the move (src/eternal/shell/moon.ts)
      }
      return e;
    }
  } finally { routed = null; }
}

const orderedEntries = () => [...entries].sort((p, q) => rankOf(q) - rankOf(p) || q.seq - p.seq);
/** The screen that owns the pad now: held buttons repeat and the stick scrolls only for it. */
const leadEntry = () => orderedEntries().find((entry) => !entry.passThrough);

/** Core 2.0.0 (L2/R2 to the ends of a long list, src/eternal/controls): one move sent straight to the screen in front, as a
 *  held D-pad repeat, without sound; answers what the screen answered. */
export function coreLeadStep(action: "up" | "down" | "left" | "right") {
  const lead = leadEntry();
  return lead ? lead.ref.current(action, true, undefined, "interface") : false;
}
/** Core 2.0.0: marks a burst of moves as fast navigation, so lists scroll instantly while it runs. */
export function coreFastNavigation(on: boolean) {
  if (on) repeatingKeys.add("down"); else repeatingKeys.delete("down");
  syncFastNavigation();
}

/** A held action belongs to the screen that received the press, even if a dialog opens only briefly. */
export function onInputOwnerLost(cancel: () => void) {
  const owner = leadEntry();
  return onLayersChange(() => { if (leadEntry() !== owner) cancel(); });
}

/** Core 2.4.0: the layer whose handler is running now (set while dispatch calls it). */
let dispatching: Entry | undefined;
/** Core 2.4.0 (the one hold rule, src/eternal/controls/holdEngine.ts): call while handling a press. `cancel` runs when the
 *  layer that took the press goes away, or a new layer opens above it (a dialog over the screen). A layer of the same rank
 *  registering again, or a pass-through layer beside it, doesn't count: in 2.3.0 such a layer (the Control Center's
 *  Bluetooth tile) made the screen holding A look like it had lost the press. */
export function onHoldOwnerLost(cancel: () => void) {
  const owner = dispatching ?? leadEntry();
  if (!owner) return () => {};
  const before = new Set(entries);
  return onLayersChange(() => {
    if (!entries.includes(owner)) { cancel(); return; }
    if (owner.passThrough) return;
    if (entries.some((entry) => !before.has(entry) && !entry.passThrough && rankOf(entry) > rankOf(owner))) cancel();
  });
}

// Aster 1.3.0's hold Back for Home is left out of Core (category 3, Vonn: B never means Home).

// ---- Which device -------------------------------------------------------

/** Keyboard and pointer use the same hints. The most recent pad input supplies the controller profile. */
export type Device = "pad" | "keys";
let device: Device = "pad";
const deviceListeners = new Set<() => void>();
let padProfile = genericPad;
let padOwnership = initialPadOwnership();
let browserClaim: PadClaim | null = null;
let nativeState: NativePadState | undefined;
type PadSample = { claim: PadClaim; at: number };
let recentNativeInput: PadSample | undefined;
let recentBrowserInput: PadSample | undefined;
let deferredBrowserInput: PadSample | undefined;
let observedNativeActivity = 0;
let lastKeyboardOrPointerAt = -Infinity;

function subscribeDevice(notify: () => void) {
  deviceListeners.add(notify);
  return () => deviceListeners.delete(notify);
}

export function usePadProfile(): PadProfile {
  return useSyncExternalStore(subscribeDevice, () => padProfile);
}

export function usePadFamily() {
  return useSyncExternalStore(subscribeDevice, () => padProfile.family);
}

// Core: Settings › Controllers can show one style of button prompts and swap A/B on Nintendo pads (src/eternal/devices).
let corePromptProfile = (profile: PadProfile) => profile;
export function setCorePadPreferences(prompts: (profile: PadProfile) => PadProfile, nintendoSwap: boolean) {
  corePromptProfile = prompts;
  coreNintendoSwap = nintendoSwap;
  updatePadOwnership(padOwnership);
}

// Core: per-controller button remapping for moving around (Settings › Controllers, src/eternal/devices/remap.ts).
// `remap` answers the action for a physical button of a pad, null for none, undefined to keep Aster's.
// Core 3.4.0 (N0614): read once by pollFrame's coreSwapAB (and corePadHas); set by setCorePadPreferences above.
let coreNintendoSwap = false;
type CoreRemap = (pad: { native?: NativePad; id?: string }, button: number) => Action | null | undefined;
let coreRemap: CoreRemap | null = null;
export function setCoreRemap(remap: CoreRemap | null) { coreRemap = remap; }
// Core 2.1.0: Core Control's stick deadzones for moving around Core (src/eternal/control/uiRemap.ts); undefined keeps Aster's.
type CoreSticks = (pad: { native?: NativePad; id?: string }, axes: readonly number[]) => readonly number[] | undefined;
let coreSticks: CoreSticks | null = null;
export function setCoreSticks(sticks: CoreSticks | null) { coreSticks = sticks; }
function coreAxes(pad: NavigationGamepad): readonly number[] {
  if (!coreSticks) return pad.axes;
  const native = pad.index < 0 ? nativeState?.pads.find((item) => item.id === -pad.index - 1) : undefined;
  return coreSticks({ native, id: (pad as Partial<Gamepad>).id }, pad.axes) ?? pad.axes;
}
function coreButton(pad: NavigationGamepad, button: number, action: Action): Action | null {
  if (!coreRemap) return action;
  const native = pad.index < 0 ? nativeState?.pads.find((item) => item.id === -pad.index - 1) : undefined;
  const mapped = coreRemap({ native, id: (pad as Partial<Gamepad>).id }, button);
  return mapped === undefined ? action : mapped;
}

function updatePadOwnership(next: PadOwnership) {
  padOwnership = next;
  const profile = corePromptProfile(next.owner?.profile ?? genericPad); // Core: prompts setting
  if (profile.family === padProfile.family && profile.model === padProfile.model && profile.home === padProfile.home) return;
  padProfile = profile;
  // One line in aster.log each time the button prompts change: which pad they follow now, and the
  // pads the native side lists (vendor:product, «v» for a virtual one). Tells a pad that left from one that took over.
  const owner = next.owner ? next.owner.key.split(":")[0].replace(/[^a-z0-9-]/gi, "") || "pad" : "none";
  const listed = nativeState?.pads.map((pad) =>
    `${(pad.vendorId ?? 0).toString(16)}:${(pad.productId ?? 0).toString(16)}${pad.virtual ? "v" : ""}`).join(",") || "none";
  void import("./api").then(({ api }) => api.log("info",
    `input/glyphs family=${profile.family} model=${profile.model ?? "none"} owner=${owner} native=${listed}`), () => {});
  for (const notify of deviceListeners) notify();
}

export function applyNativePadState(next: NativePadState, activity = false) {
  const previous = nativeState;
  if (previous && next.sequence < previous.sequence) return;
  if (activity && next.activitySequence > observedNativeActivity && next.activeId !== null) {
    observedNativeActivity = next.activitySequence;
    const sampledAt = nativeInputTime(next);
    if (sampledAt >= lastKeyboardOrPointerAt && acceptsPadInput()) {
      lastPadPress = Math.max(lastPadPress, sampledAt);
      setDevice("pad");
    }
  }
  if (previous?.sequence === next.sequence) return;
  nativeState = next;
  const pad = next.available ? next.pads.find((item) => item.id === next.activeId) : undefined;
  if (!pad) {
    if (previous?.activeId != null) {
      recentNativeInput = undefined;
      const browserPad = lastPad && inputWindow.navigator.getGamepads?.()[lastPad.index];
      // The virtual pad of a game that ended leaves the real one: its prompts, without waiting for a press.
      const only = next.available ? onlyRealPad(next.pads) : undefined;
      updatePadOwnership(initialPadOwnership(browserPad?.connected && browserPad.id === lastPad?.id ? browserClaim
        : only ? { key: `native:${only.id}`, profile: nativePadProfile(only) } : null));
    }
    return;
  }
  const nextClaim = { key: `native:${pad.id}`, profile: nativePadProfile(pad) };
  const detached = padOwnership.owner?.key.startsWith("native:") &&
    !next.pads.some((item) => `native:${item.id}` === padOwnership.owner?.key);
  if (detached) padOwnership = initialPadOwnership();
  if (next.activitySequence > (previous?.activitySequence ?? 0)) {
    const sampledAt = nativeInputTime(next);
    const sample = { claim: nextClaim, at: sampledAt };
    recentNativeInput = sample;
    if (deferredBrowserInput && samePadInput(deferredBrowserInput, sample)) deferredBrowserInput = undefined;
    if (!recentBrowserInput || recentBrowserInput.at <= sampledAt || samePadInput(recentBrowserInput, sample)) {
      updatePadOwnership(claimPad(padOwnership, nextClaim, sampledAt));
    }
  } else if (padOwnership.owner?.key === nextClaim.key || !previous || detached) {
    updatePadOwnership({ ...padOwnership, owner: nextClaim });
  }
}

function nativeInputTime(state: NativePadState) {
  const age = typeof state.activityAtUnixMs === "number" ? Math.max(0, Date.now() - state.activityAtUnixMs) : 0;
  return performance.now() - age;
}

function samePadInput(browser: PadSample, native: PadSample) {
  // A WebView report and an SDL report for the same input may arrive one poll apart.
  if (Math.abs(browser.at - native.at) > PAD_HANDOFF_MS) return false;
  const a = browser.claim.profile;
  const b = native.claim.profile;
  if (a.family === "generic" || b.family === "generic") return true;
  if (a.family !== b.family) return false;
  return a.model === b.model || a.model === null || b.model === null ||
    a.family === "xbox" && a.home === "generic" && a.model === "xbox360";
}

function showDevice(next: Device) {
  if (device === next) return;
  device = next;
  for (const notify of deviceListeners) notify();
}

function setDevice(d: Device, repeating = false) {
  const frame = inputWindow.document.documentElement;
  if (d === "pad" && repeating && device !== "pad") return;
  frame.removeAttribute("data-pointer-navigation");
  if (d === "pad" && !frame.hasAttribute("data-pad-cursor")) {
    if (inputWindow !== window) {
      document.documentElement.removeAttribute("data-pointer-navigation");
      document.documentElement.setAttribute("data-pad-cursor", "");
    }
    if ("__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/core").then(({ invoke }) => invoke("hide_pointer_for_pad")).catch(() => {});
    }
  }
  frame.toggleAttribute("data-pad-cursor", d === "pad");
  showDevice(d);
}

export function useInputDevice(): Device {
  return useSyncExternalStore(subscribeDevice, () => device);
}

// ---- Gamepad -------------------------------------------------------------

const BUTTONS: [number, Action][] = [
  [0, "a"], [1, "b"], [2, "x"], [3, "y"],
  [4, "lb"], [5, "rb"], [6, "lt"], [7, "rt"],
  [8, "view"], [9, "menu"], [10, "l3"], [11, "r3"],
  [12, "up"], [13, "down"], [14, "left"], [15, "right"], [16, "home"],
];
export type NativeNavigationSample = {
  id: number;
  buttons: number;
  axes: readonly [number, number, number, number, number, number];
  youtube_back_held?: boolean;
  panel_ticket?: number;
  /** A Home chord is in progress on this pad: its buttons and triggers are left out of the sample. */
  home_chord?: boolean;
};
type NavigationGamepad = Pick<Gamepad, "index" | "connected" | "mapping"> & {
  homeChord?: boolean;
  axes: readonly number[];
  buttons: readonly (Pick<GamepadButton, "pressed" | "value"> | undefined)[];
};
/** Index 17 is the touchpad press (SDL button 20); 16, Home, is read natively. Core 1.4.0: index 18 is MISC1 (SDL
 *  button 15), the Share and Capture buttons; Rust acts on it for SDL's pads (src-tauri/src/eternal/capture.rs). */
/** Core 2.4.0: index 23 is a Steam Controller's "..." (quick access) button, which Rust reports as bit 26
 *  (src-tauri/src/eternal/pads.rs QUICK_ACCESS_BIT) instead of MISC1. */
const SDL_BUTTONS = [0, 1, 2, 3, 9, 10, -1, -1, 4, 6, 7, 8, 11, 12, 13, 14, -1, 20, 15, 16, 17, 18, 19, 26] as const;
/** Core 2.3.0: indices 19 to 22 are SDL's four paddles (16 to 19), the back buttons, for shortcuts only. */
const SPARES: readonly [number, SpareButton][] = [[19, "r4"], [20, "l4"], [21, "r5"], [22, "l5"]];
const sparesHeld = new Map<number, Set<SpareButton>>();
let nativeNavigation: NavigationGamepad[] = [];
let nativePanelTicket: number | undefined;
let inputPanelTicket: number | undefined;
let nativeYouTubeBackHeld = false;
let resumeAfterYouTubeBack: (() => void) | undefined;

export function finishAfterYouTubeBackRelease(finish: () => void) {
  resumeAfterYouTubeBack = finish;
  return () => {
    if (resumeAfterYouTubeBack === finish) resumeAfterYouTubeBack = undefined;
  };
}

export function setNativeNavigation(samples: readonly NativeNavigationSample[]) {
  // SDL devices and WebView2 devices have separate ID spaces. Only use one source of
  // navigation actions per frame to avoid replaying the same physical press.
  nativePanelTicket = samples[0]?.panel_ticket;
  if (samples.length) wakeInput();
  nativeYouTubeBackHeld = samples.some(sample => sample.youtube_back_held);
  const seen = new Set<number>();
  nativeNavigation = samples.map(({ id, buttons, axes, home_chord }) => {
    seen.add(id);
    return {
      index: -(id + 1),
      connected: true,
      mapping: "standard",
      homeChord: home_chord === true,
      axes: axes.slice(0, 4).map((axis) => axis / (axis < 0 ? 32768 : 32767)),
      buttons: SDL_BUTTONS.map((which, index) => {
        if (index === 6 || index === 7) {
          // Core 2.5.0 (his 2.4.0 tour, View + R2 skipped three songs): a trigger counts once it's half way in and is let go
          // only below a third, so a finger resting near half way is one press, not several.
          const value = Math.max(0, axes[index - 2] / 32767);
          return { pressed: coreTrigger(id, index, value), value };
        }
        const value = Number(which >= 0 && (buttons & (1 << which)) !== 0);
        return { pressed: value > 0.5, value };
      }),
    };
  });
  for (const id of triggersDown.keys()) if (!seen.has(id)) triggersDown.delete(id);
}
/** Core 2.5.0: the triggers' margin (count at half, let go below a third), per SDL pad. */
export const TRIGGER_PRESS = 0.5;
export const TRIGGER_RELEASE = 1 / 3;
const triggersDown = new Map<number, number>();
function coreTrigger(id: number, index: number, value: number) {
  const bit = 1 << index;
  const was = ((triggersDown.get(id) ?? 0) & bit) !== 0;
  const down = was ? value >= TRIGGER_RELEASE : value >= TRIGGER_PRESS;
  const bits = down ? (triggersDown.get(id) ?? 0) | bit : (triggersDown.get(id) ?? 0) & ~bit;
  if (bits) triggersDown.set(id, bits); else triggersDown.delete(id);
  return down;
}

const VERTICAL_DIRECTIONS = new Set<Action>(["up", "down"]);
const HORIZONTAL_DIRECTIONS = new Set<Action>(["left", "right"]);
const DIRECTIONS = new Set<Action>([...VERTICAL_DIRECTIONS, ...HORIZONTAL_DIRECTIONS]);
const REPEATS = new Set<Action>([...DIRECTIONS, "lb", "rb", "lt", "rt"]);
const repeatingKeys = new Set<Action>();
const repeatingPad = new Set<Action>();

export function isFastNavigation() {
  return repeatingPad.size > 0 || repeatingKeys.size > 0;
}

export function navigationScrollBehavior(reduced = false, axis: "x" | "y" = "y"): ScrollBehavior {
  const directions = axis === "x" ? HORIZONTAL_DIRECTIONS : VERTICAL_DIRECTIONS;
  for (const action of directions) {
    if (repeatingKeys.has(action) || repeatingPad.has(action)) return "instant";
  }
  return reduced ? "instant" : "smooth";
}

function syncFastNavigation() {
  document.documentElement.toggleAttribute("data-fast-navigation", isFastNavigation());
  if (inputWindow !== window) inputWindow.document.documentElement.toggleAttribute("data-fast-navigation", isFastNavigation());
}
const FIRST_REPEAT = 340;
const REPEAT_SLOW = 95;
const REPEAT_FAST = 48;
const REPEAT_ACCELERATES_AFTER = 1600;
let horizontalPadRepeatMs: number | undefined;

/** Time budget for a shelf to present the next card in the current pad repeat. */
export const padShelfRepeatMs = () => horizontalPadRepeatMs;

const STICK = 0.55;
const ANALOG_DEAD_ZONE = 0.18;

const held = new Map<Action, { since: number; last: number; owner?: Entry; blocked?: boolean; pointerInterrupted?: boolean }>();
/** Core 1.4.0: a pad button still held right now (Search's hold Y to talk, src/eternal/search/CoreSearch.tsx). */
export const coreActionHeld = (action: Action) => !!held.get(action) && !held.get(action)?.pointerInterrupted;
/** Core 2.0.0: how long a pad button has been held now, in ms; 0 when it is up, -1 when the mouse took over mid-hold
 *  (the picture in picture big view's hold B, Jarvis's push to talk). Core 2.4.0: a press whose repeats stopped (another
 *  layer ranked first) is still held: only the button's own state counts (the one hold rule, eternal/controls/holdEngine.ts). */
export function coreHeldMs(action: Action) {
  const press = held.get(action);
  if (!press) return 0;
  return press.pointerInterrupted ? -1 : Math.max(1, performance.now() - press.since);
}
/** Core 2.4.0 (the one hold rule): whether a pad button is really down now, read from the controllers' own last report (SDL's
 *  when Core reads them natively, else the WebView's), whatever screen is in front and whether repeats reach it. "unknown":
 *  no controller can be read at all; "pointer": the mouse took over mid-hold. Remapping and the Nintendo A/B swap count. */
export function corePadState(action: Action): "down" | "up" | "unknown" | "pointer" {
  if (held.get(action)?.pointerInterrupted) return "pointer";
  const pads: (NavigationGamepad | null)[] = nativeNavigation.length ? nativeNavigation
    : [...(inputWindow.navigator.getGamepads?.() ?? [])].filter((pad) => !!pad?.connected);
  if (!pads.length) return "unknown";
  return pads.some((pad) => !!pad && corePadHas(pad, action)) ? "down" : "up";
}
function corePadHas(pad: NavigationGamepad, action: Action) {
  const swap = coreNintendoSwap && padOwnership.owner?.profile.family === "nintendo" && (action === "a" || action === "b");
  const wanted: Action = swap ? (action === "a" ? "b" : "a") : action;
  if (wanted === "menu") return !!pad.buttons[9]?.pressed;
  if (wanted === "view") return !!pad.buttons[8]?.pressed || !!pad.buttons[17]?.pressed;
  if (DIRECTIONS.has(wanted)) {
    const [x = 0, y = 0] = coreAxes(pad);
    if (wanted === "left" && x < -STICK || wanted === "right" && x > STICK || wanted === "up" && y < -STICK || wanted === "down" && y > STICK) return true;
  }
  if (wanted === "r3" && coreQuickAccess(pad)) return true;
  return BUTTONS.some(([i, base]) => {
    const b = pad.buttons[i];
    return !!b && (b.pressed || b.value > 0.5) && coreButton(pad, i, base) === wanted;
  });
}
/** A held press still belongs to its screen: a pass-through layer (the shell's own buttons) only has to still be there. */
const ownsHeld = (owner: Entry) => owner.passThrough ? entries.includes(owner) : leadEntry() === owner;
let lastPad: Gamepad | null = null;
let lastAnalog: { owner: Entry; at: number } | null = null;
let lastPadHome: { at: number; origin: Exclude<InputOrigin, "interface"> } | null = null;

/** When the native bridge last reported the Guide button, and the report a browser fallback already deferred to. */
let nativeGuideAt = -Infinity;
let nativeGuideClaimed = -Infinity;
/** The native bridge reported this same press: the browser's fallback (which acts only on release) must not
 *  toggle the Control Center a second time. Each native report covers one browser release, within 3 s. */
function nativeHandledGuide() {
  if (nativeGuideAt <= nativeGuideClaimed || performance.now() - nativeGuideAt > 3000) return false;
  nativeGuideClaimed = nativeGuideAt;
  return true;
}

export function homeFromNative(windowsKey = false) {
  if (windowsKey) {
    lastKeyboardOrPointerAt = performance.now();
    setDevice("keys");
    dispatch("home");
    return;
  }
  nativeGuideAt = performance.now();
  setDevice("pad");
  dispatch("home", false, "nativePad");
}

export function markNativeGuidePresentation(windowsKey = false) {
  if (windowsKey) {
    lastKeyboardOrPointerAt = performance.now();
    setDevice("keys");
  } else {
    nativeGuideAt = performance.now();
    setDevice("pad");
    lastPadHome = { at: performance.now(), origin: "nativePad" };
    coreHomePress?.(true); // Core 2.0.0
  }
  markActivity();
  wake();
  sound.open();
}
let projectionSerial = 0, projectionUntil = 0;
function projectionInput([serial, blocked]: [number, boolean]) {
  if (serial < projectionSerial) return;
  projectionSerial = serial;
  // A fresh launch never inherits a late release. Expire if the bridge dies.
  projectionUntil = blocked ? performance.now() + 3000 : 0;
  if (blocked && inputWindow === window) pausePad();
}
function projectionCovered() {
  return performance.now() < projectionUntil;
}
function shieldProjection(event: Event) {
  if (!projectionCovered()) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

let backgroundOk = () => false;
let inputWindow: Window = globalThis.window;
let inputFrame = 0;

function acceptsPadInput() {
  const page = inputWindow.document;
  if (page.hidden || (inputWindow !== window && page.body?.inert)) return false;
  if (inputWindow === window && projectionCovered()) return false;
  // The detached WebView can be in front without owning DOM focus. Only a native
  // sample for this exact presentation may substitute for it, never a previous popup.
  if (inputWindow !== window && inputPanelTicket !== undefined && nativeNavigation.length) {
    return nativePanelTicket === inputPanelTicket;
  }
  return page.hasFocus() || (inputWindow === window && backgroundOk());
}

/**
 * Lets the pad drive Aster while visible but unfocused (Windows may deny focus at
 * autostart). The shell turns this off while a game runs, so input never leaks.
 */
export function setBackgroundInput(check: () => boolean) {
  backgroundOk = check;
}

type BrowserGuide = { started: number; epoch: number; opened: boolean; lastPressed: Map<number, string>; scope: number };
let browserGuide: BrowserGuide | undefined;
let guideScope = 0;
const guideConnections = new Map<number, number>();
function guideIdentity(pad: Gamepad) {
  return (guideConnections.get(pad.index) ?? 0) + ":" + pad.id;
}
function ownsGuide(press: BrowserGuide) {
  if (press.scope !== guideScope || !acceptsPadInput()) return false;
  const pads = inputWindow.navigator.getGamepads?.();
  return [...press.lastPressed].some(([index, id]) => {
    const pad = pads?.[index];
    return pad?.connected && guideIdentity(pad) === id;
  });
}

/** Fallback for environments where the native sampling command failed. */
const SAME_HOME_PRESS = 650;

function fallbackGuide(dashboard: boolean, press: BrowserGuide) {
  const windowMs = [press.epoch, Date.now()];
  // SDL polls independently. Wait one tick but preserve the observed press.
  window.setTimeout(async () => {
    if (!ownsGuide(press)) return;
    const {invoke} = await import("./asterApi");
    const seen = await invoke<boolean>("guide_native_ready", {windowMs}).catch(() => undefined);
    if (seen || !ownsGuide(press)) return;
    // A previous presentation may still have an unclaimed report. Only use
    // that coarser guard if the bridge could not match the sampled interval.
    if (seen === undefined && nativeHandledGuide()) return;
    if (dashboard) window.dispatchEvent(new Event("aster-web-dashboard"));
    else dispatch("home", false, seen === false ? "interface" : "browserPad");
  }, 48);
}
const menuPairs = new Map<number, { single: Action; chord: boolean; since?: number; held?: boolean; sent?: boolean; with?: Set<ChordInput>;
  talkAsked?: boolean; talking?: boolean }>();
/** Core 2.4.0: how long Start waits for View before it counts as Start alone (sent on press).
 *  Core 2.5.0 (his 2.4.0 tour, the 85% view opened and fell back small): 40 ms let a Start slip out before View joined, and
 *  Start on Home opens the Control Center, which shrinks the big view. Start is now held back until it's let go, or for
 *  150 ms, while View could still join it. */
const START_CHORD_GRACE_MS = 150;
/** Core 2.5.0: one line per View+Menu chord in aster.log (logInput keeps one line per 2 s, too few for this proof). */
function coreChordLog(line: string) {
  void import("./api").then(({ api }) => api.log("info", `[ui] input: ${line}`), () => {});
}
/** Core 2.3.0: buttons that were part of a View chord stay away from the screens until they're let go, View or not. */
const chordHeld = new Map<number, Set<ChordInput>>();
function corePadRef(pad: NavigationGamepad): CorePadRef {
  const native = pad.index < 0 ? nativeState?.pads.find((item) => item.id === -pad.index - 1) : undefined;
  return { native, id: (pad as Partial<Gamepad>).id };
}
/** Core 3.4.0 (N0618): a pad's reference from its index alone (the pad may be gone). */
function corePadRefOf(index: number): CorePadRef {
  const native = index < 0 ? nativeState?.pads.find((item) => item.id === -index - 1) : undefined;
  const id = index >= 0 ? inputWindow.navigator.getGamepads?.()[index]?.id : undefined;
  return { native, id };
}
/** Core 3.4.0 (N0618): a View shortcut or back button held when its pad goes (focus lost, disconnected, forgotten, the Home
 *  shortcut changed) is told it ended, as the Home interruption does, so a timed hold never completes or sticks. */
function endHeldShortcuts(index?: number) {
  for (const [at, pair] of menuPairs) {
    if (index !== undefined && at !== index) continue;
    if (pair.with?.size) coreChord?.(corePadRefOf(at), "end", undefined, [...pair.with], true);
    pair.with = undefined;
  }
  for (const [at, spares] of sparesHeld) {
    if (index !== undefined && at !== index) continue;
    for (const spare of spares) coreChord?.(corePadRefOf(at), "end", spare, [], false);
    sparesHeld.delete(at);
  }
}
/** Core 2.2.0: once View and Menu fire picture in picture on any pad, no View or Menu tap counts again, from any pad or
 *  source, until every pad has let go of both for CHORD_SETTLE_MS. The per-pad pairs above are dropped when a pad's
 *  index or source changes mid-chord (picture in picture moves the foreground), which leaked a lone View. */
let chordLatch: { releasedAt: number | null } | null = null;
const CHORD_SETTLE_MS = 250;
/** Pads in the middle of a Home chord (Core: `chordHeld` above is the View chord's). */
const homeHeld = new Set<number>();
const pendingStick = new Set<number>();
/* Home + R2 / L2 is the volume, Home + a button a shortcut (Core): nothing of a Home chord is navigation, not as a
   press, not as a repeat and not when it is let go. The native bridge hides the chord itself and says so
   (home_chord); this is the same rule for a pad only the WebView reads. Per pad: the buttons to ignore until
   each has been released. */
const browserChordMuted = new Map<number, Set<number>>();
function browserHomeChord(pad: NavigationGamepad, home: boolean) {
  const muted = browserChordMuted.get(pad.index);
  if (!home && !muted) return undefined;
  const hidden = muted ?? new Set<number>();
  pad.buttons.forEach((button, index) => {
    const down = !!button && (button.pressed || button.value > 0.1);
    if (!down) hidden.delete(index);
    else if (home) hidden.add(index);
  });
  if (!home && !hidden.size) {
    browserChordMuted.delete(pad.index);
    return undefined;
  }
  browserChordMuted.set(pad.index, hidden);
  return hidden;
}
let homeShortcut = 0;
const shortcutSubscribers = new Set<() => void>();
export function configureHomeShortcut(index?: number) {
  const next = homeShortcutIndex(index);
  if (next === homeShortcut) return;
  homeShortcut = next;
  guideScope++;
  browserGuide = undefined;
  endHeldShortcuts();
  menuPairs.clear();
  chordHeld.clear();
  homeHeld.clear();
  pendingStick.clear();
  browserChordMuted.clear();
  for (const notify of shortcutSubscribers) notify();
}
function subscribeShortcut(notify: () => void) {
  shortcutSubscribers.add(notify);
  return () => { shortcutSubscribers.delete(notify); };
}
export function useHomeShortcut() {
  return useSyncExternalStore(subscribeShortcut, () => homeShortcut);
}
/** Outside React: the Home combination in use (0 for the Home button) and the pad last used, for a notice. */
export const currentHomeShortcut = () => homeShortcut;
export const currentPadProfile = (): PadProfile => padProfile;
const padInputs = new Map<number, { id: string; buttons: number; axes: number }>();

function recordPadInput(pad: Gamepad, analog: boolean) {
  let buttons = 0;
  let axes = 0;
  for (let index = 0; index < pad.buttons.length && index < 32; index++) {
    if (pad.buttons[index].pressed || pad.buttons[index].value > 0.5) buttons |= 1 << index;
  }
  for (let index = 0; index < pad.axes.length && index < 16; index++) {
    const value = pad.axes[index];
    const threshold = analog && (index === 1 || pad.mapping === "standard" && index === 3) ? ANALOG_DEAD_ZONE : STICK;
    if (Math.abs(value) > threshold) axes |= 1 << (2 * index + Number(value > 0));
  }
  const previous = padInputs.get(pad.index);
  if (previous?.id !== pad.id || previous.buttons !== buttons || previous.axes !== axes) {
    padInputs.set(pad.index, { id: pad.id, buttons, axes });
  }
  if (previous?.id !== pad.id) return (buttons | axes) !== 0;
  return ((buttons & ~previous.buttons) | (axes & ~previous.axes)) !== 0;
}

/** Core 2.4.0: the "..." (quick access) button of a Valve pad (the Steam Controller), SDL's MISC1 (index 18 here). */
const VALVE_VENDOR = 0x28de;
function coreQuickAccess(pad: NavigationGamepad) {
  if (pad.index >= 0) return false;
  if (pad.buttons[23]?.pressed) return true; // the Steam Controller's own bit (pads.rs)
  if (!pad.buttons[18]?.pressed) return false;
  return nativeState?.pads.find((item) => item.id === -pad.index - 1)?.vendorId === VALVE_VENDOR;
}

/** Core 2.0.0: the family of one pad as read now (an SDL pad by its own identity, a WebView pad by its id), falling back
 *  to the owner's real profile (never the prompt style chosen in Settings). */
function corePadFamily(pad: NavigationGamepad) {
  if (pad.index < 0) {
    const native = nativeState?.pads.find((item) => item.id === -pad.index - 1);
    if (native) return native.family;
  } else {
    const id = (pad as Partial<Gamepad>).id;
    if (id) return browserPadProfile(id).family;
  }
  return (padOwnership.owner?.profile ?? genericPad).family;
}

function claimBrowserPad(pad: Gamepad) {
  const now = performance.now();
  const sampledAt = pad.timestamp > 0 && pad.timestamp <= now + 1 ? Math.min(pad.timestamp, now) : now;
  const key = `browser:${pad.index}:${pad.id}`;
  lastPad = pad;
  if (browserClaim?.key !== key) browserClaim = { key, profile: browserPadProfile(pad.id) };
  const sample = { claim: browserClaim, at: sampledAt };
  if (!recentNativeInput || !samePadInput(sample, recentNativeInput)) {
    recentBrowserInput = sample;
    if (nativeState?.available) deferredBrowserInput = sample;
    else updatePadOwnership(claimPad(padOwnership, browserClaim, sampledAt));
  }
  if (sampledAt >= lastKeyboardOrPointerAt) {
    lastPadPress = Math.max(lastPadPress, sampledAt);
    setDevice("pad");
  }
}

function forgetBrowserPad(index: number) {
  padInputs.delete(index);
  endHeldShortcuts(index);
  menuPairs.delete(index);
  if (lastPad?.index !== index) return;
  if (deferredBrowserInput?.claim.key === browserClaim?.key) deferredBrowserInput = undefined;
  if (recentBrowserInput?.claim.key === browserClaim?.key) recentBrowserInput = undefined;
  const lostOwner = padOwnership.owner?.key === browserClaim?.key;
  lastPad = null;
  browserClaim = null;
  if (lostOwner) updatePadOwnership(initialPadOwnership(recentNativeInput?.claim ?? null));
}

type HorizontalMode = "pages" | "level" | "seek";
const horizontalTargets = new Set<{ priority: number; ref: { current: HorizontalMove }; mode: HorizontalMode }>();
export function useRightStick(handler: HorizontalMove, priority: number, active: boolean, mode: HorizontalMode = "pages") {
  const suspended = useSurfaceSuspended();
  active = active && !suspended;
  const ref = useRef(handler);
  ref.current = handler;
  useLayoutEffect(() => {
    if (!active) return;
    const target = { priority, ref, mode };
    horizontalTargets.add(target);
    return () => { horizontalTargets.delete(target); };
  }, [priority, active, mode]);
}
// Core 2.3.0 (controls map, src/eternal/controls/map.ts): a sideways flick of the right stick on a focused notice clears it,
// and the right stick scrolls a page where nothing focused has pages (Settings with the focus on its categories). Both are
// read from the same right stick as the pages above; while a flick target is in front the stick turns no pages there.
type Flick = (side: -1 | 1) => void;
const flickTargets = new Set<{ priority: number; ref: { current: Flick } }>();
export function useRightStickFlick(handler: Flick, priority: number, active: boolean) {
  const suspended = useSurfaceSuspended();
  active = active && !suspended;
  const ref = useRef(handler);
  ref.current = handler;
  useLayoutEffect(() => {
    if (!active) return;
    const target = { priority, ref };
    flickTargets.add(target);
    return () => { flickTargets.delete(target); };
  }, [priority, active]);
}
type StickScroll = (value: number, seconds: number) => void;
/** Core 2.4.0: below this the right stick doesn't scroll a page (the helper's own dead zone, STICK_SCROLL_DEAD_ZONE). */
const STICK_SCROLL_REST = .15;
const scrollTargets = new Set<{ priority: number; ref: { current: StickScroll } }>();
/** The right stick's up and down only, as its tilt (-1..1, + is down; Core 2.4.0: not eased, see
 *  src/eternal/controls/useStickScroll.ts) and the frame's seconds: for a page whose left stick and D-pad move the focus
 *  (causes-shell §12). */
export function useRightStickScroll(handler: StickScroll, priority: number, active: boolean) {
  const suspended = useSurfaceSuspended();
  active = active && !suspended;
  const ref = useRef(handler);
  ref.current = handler;
  useLayoutEffect(() => {
    if (!active) return;
    const target = { priority, ref };
    scrollTargets.add(target);
    return () => { scrollTargets.delete(target); };
  }, [priority, active]);
}
function frontTarget<T extends { priority: number }>(targets: Set<T>): T | undefined {
  if (!targets.size || textEntryActive() || homeIntroPlaying()) return;
  const top = topPriority();
  let selected: T | undefined;
  for (const target of targets) if (target.priority >= (selected?.priority ?? top)) selected = target;
  return selected;
}
let flickRead: ((sample: { t: number; x: number; y: number }) => -1 | 0 | 1) | undefined;
let lastStickScroll = -Infinity;
/** Core 2.3.0: set by src/eternal/controls (map.ts's createFlickReader), so input.ts carries no rule of its own. */
export function setCoreFlickReader(reader: () => (sample: { t: number; x: number; y: number }) => -1 | 0 | 1) { flickRead = reader(); }
function coreStick(t: number, tilt: { x: number; y: number }, listening: boolean): boolean {
  const flick = listening ? frontTarget(flickTargets) : undefined;
  if (flick && flickRead) {
    const side = flickRead({ t, x: tilt.x, y: tilt.y });
    if (side) { markActivity(); flick.ref.current(side); }
  }
  const scroll = listening && !flick ? frontTarget(scrollTargets) : undefined;
  // Core 2.4.0: the tilt itself goes to the screen; the shared scroll helper (src/eternal/controls/useStickScroll.ts) owns
  // the dead zone and the speed curve.
  if (scroll && Math.abs(tilt.y) > STICK_SCROLL_REST && Math.abs(tilt.y) > Math.abs(tilt.x)) {
    const seconds = Math.min(.05, Math.max(0, t - lastStickScroll) / 1000);
    lastStickScroll = t;
    lastInput = Date.now();
    scroll.ref.current(Math.max(-1, Math.min(1, tilt.y)), seconds);
    return true;
  }
  lastStickScroll = t;
  return !!flick;
}

const repeatHorizontal = horizontalRepeater();
function rightTarget(levelOnly = false) {
  if (textEntryActive() || homeIntroPlaying()) return;
  const priority = topPriority();
  let selected: { priority: number; ref: { current: HorizontalMove }; mode: HorizontalMode } | undefined;
  for (const target of horizontalTargets) if (target.priority >= (selected?.priority ?? priority)) selected = target;
  if (selected && levelOnly && selected.mode === "pages") return;
  if (selected) return { owner: selected, move: selected.ref.current, page: selected.mode !== "level" };
  return focusedLevel(inputWindow.document);
}
function wakeFromStick() {
  markActivity();
  return wake();
}

// The right stick as read this frame, for the cover in focus to lean toward (coverLife.ts).
let rightStick = { x: 0, y: 0 };
let browserTilt: { x: number; y: number } | undefined;
/** The right stick as Aster read it this frame, from the native pad or the WebView's. */
export function currentRightStick() { return Math.hypot(rightStick.x, rightStick.y) > .2 || !browserTilt ? rightStick : browserTilt; }
let stickLeaning = false;

let lastPosition: { owner: Entry; at: number } | undefined;
let stickActive = false;

function activeActions(analog: boolean, position?: { x: number; y: number }): { actions: Set<Action>; vertical: number; viewPadId?: number } {
  let viewPadId: number | undefined;
  const out = new Set<Action>();
  rightStick = { x: 0, y: 0 };
  browserTilt = undefined;
  let vertical = 0;
  let moving = false;
  const browserPads = inputWindow.navigator.getGamepads?.() ?? [];
  let latest: Gamepad | undefined;
  let menuHeldAnywhere = false; // Core 2.2.0: View or Menu down on any pad, from either source
  const guidePressed = new Map<number, string>();
  let guidePadStillConnected = false;
  for (const pad of browserPads) {
    if (!pad?.connected) continue;
    noteRawPad(pad); // Core 3.2.0
    if (nativeNavigation.length && pad.mapping === "standard") {
      const [, , x = 0, y = 0] = pad.axes;
      if (x*x + y*y > .04 && (!browserTilt || x*x + y*y > browserTilt.x**2 + browserTilt.y**2)) browserTilt = { x, y };
    }
    // Keep the WebView's handle for rumble and its source-specific identity fallback.
    if (recordPadInput(pad, analog) && (!latest || pad.timestamp > latest.timestamp ||
      pad.timestamp === latest.timestamp && pad.index === lastPad?.index)) {
      latest = pad;
    }
    if (pad.mapping === "standard") menuHeldAnywhere ||= !!pad.buttons[8]?.pressed || !!pad.buttons[9]?.pressed || !!pad.buttons[17]?.pressed;
    if (pad.mapping === "standard" && "__TAURI_INTERNALS__" in window) {
      const touch = padProfile.model === "dualshock4" || padProfile.model === "dualsense";
      if (homeButtonsDown(homeShortcut, touch, key => !!pad.buttons[key]?.pressed)) guidePressed.set(pad.index, guideIdentity(pad));
      if (browserGuide?.lastPressed.has(pad.index)) guidePadStillConnected ||= browserGuide.lastPressed.get(pad.index) === guideIdentity(pad);
    }
  }
  const gamepads: readonly (NavigationGamepad | null)[] = nativeNavigation.length ? nativeNavigation : browserPads;
  const connected = new Set<number>();
  let captureDown = false; // Core 1.4.0: a browser pad's capture button (Create on a PlayStation pad)
  for (const pad of gamepads) {
    if (!pad?.connected) continue;
    connected.add(pad.index);
    if (pad.index < 0) noteRawPad(pad); // Core 3.2.0: SDL's pads (the browser's were noted above)
    // Andrea, 14 Dec: on a DualSense or DualShock 4 the navigation menu opens with a press of the touchpad
    // (button 17), not with Share.
    const touch = padProfile.model === "dualshock4" || padProfile.model === "dualsense";
    // A pad the WebView reads itself (index 0 and up) shows its own Home button, or the whole combination.
    const homeDown = pad.index >= 0 && "__TAURI_INTERNALS__" in window &&
      (!!pad.buttons[16]?.pressed && pad.mapping === "standard" || homeButtonsDown(homeShortcut, touch, key => !!pad.buttons[key]?.pressed));
    const hidden = pad.index < 0 ? undefined : browserHomeChord(pad, homeDown);
    const chord = !!pad.homeChord || !!hidden ||
      chordOwnsInput(homeShortcut, homeHeld.has(pad.index), touch, key => !!pad.buttons[key]?.pressed);
    if (chord) {
      pendingStick.delete(pad.index);
      homeHeld.add(pad.index);
      // Core: a View chord Home interrupts ends as if View were let go, and never as a tap.
      const cut = menuPairs.get(pad.index)?.with;
      if (cut?.size) coreChord?.(corePadRef(pad), "end", undefined, [...cut], true);
      menuPairs.delete(pad.index);
    } else homeHeld.delete(pad.index);
    const touchpad = !!pad.buttons[17]?.pressed;
    // Core 2.0.0: whether this pad is a PlayStation pad is read from the pad itself, not from the pad that owns the
    // prompts (Settings › Controllers can show Xbox prompts on a DualSense): its Create button is capture only.
    const playstation = corePadFamily(pad) === "playstation";
    const viewDown = touchpad || !playstation && !!pad.buttons[8]?.pressed, menuDown = !!pad.buttons[9]?.pressed;
    let pair = menuPairs.get(pad.index);
    menuHeldAnywhere ||= viewDown || menuDown || !!pad.buttons[8]?.pressed;
    if (!chord && (viewDown || menuDown)) {
      // Core 2.2.0: a pair that starts while the chord's latch holds is part of that chord, never a tap.
      if (!pair) { pair = {single: viewDown ? "view" : "menu", chord: !!chordLatch, since: performance.now()}; menuPairs.set(pad.index, pair); }
      // Andrea, 14 Dec: View and Menu together are no longer Home; the two pressed together do nothing.
      // Core 1.4.0: the two together are picture in picture (src/eternal/media/pipPlayer.ts).
      if (viewDown && menuDown && !pair.chord) {
        pair.chord = true; chordLatch = { releasedAt: null };
        // Core 2.5.0: the proof on his PC (review, PiP): the gap between the two, and whether a Start went out first.
        coreChordLog(`View+Menu chord (gap ${Math.round(performance.now() - (pair.since ?? performance.now()))} ms), ${pair.sent ? "Start already sent" : pair.single === "menu" ? "Start held back" : "View first"}`);
        // Core 2.5.0: a View held for Jarvis lets go when Start joins it.
        if (pair.talking) { pair.talking = false; coreViewAlone?.(corePadRef(pad), "joined", "menu"); }
        // Core 3.0.0: picture in picture is Home + Start now (read in Rust); View + Start does nothing on Core's screens.
      }
      // Core 2.4.0 (2.3.0 tour: hold Start never reached a widget's full page): View is the only shortcut key now, so Start
      // pressed on its own is sent on press and stays down while held, like any button (after a moment's wait, so View
      // and Start pressed together are still picture in picture). Sent once, it isn't sent again when let go.
      if (menuDown && !viewDown && pair.single === "menu" && !pair.chord && !chordLatch
        && (pair.sent || performance.now() - (pair.since ?? performance.now()) >= START_CHORD_GRACE_MS)) {
        pair.sent = true;
        out.add("menu");
      }
      // Core 2.3.0: View held alone on a pad with no stick click is its hold L3 (Home), once; letting go then does nothing.
      if (viewDown && !menuDown && !pair.chord && !pair.held && pair.single === "view" && coreViewAlone
        && performance.now() - (pair.since ?? performance.now()) >= CORE_VIEW_ALONE_HOLD_MS && coreViewAlone(corePadRef(pad), "hold")) {
        pair.held = true; markActivity(); setDevice("pad");
      }
      // Core 2.5.0 (his words, 23 Dec: "select will be Jarvis button"): View held alone 1 s on Core's own page talks to Jarvis
      // (shortcuts.ts checks the pad: never one whose held − is Home). Asked once; once talking, letting go sends nothing.
      // A button that joined first made it a shortcut (pair.chord), so a shortcut is never held up or mistaken for a talk.
      if (viewDown && !menuDown && !pair.chord && !pair.held && !pair.talkAsked && pair.single === "view" && coreViewAlone
        && inputWindow === window && performance.now() - (pair.since ?? performance.now()) >= CORE_VIEW_TALK_MS) {
        pair.talkAsked = true;
        if (coreViewAlone(corePadRef(pad), "talk")) { pair.held = true; pair.talking = true; markActivity(); setDevice("pad"); }
      }
    } else if (pair) {
      if (!pair.chord && !pair.held && !pair.sent && !chordLatch) {
        // Core 2.3.0: View alone is nothing, or L3 on a pad with no stick click.
        if (pair.single === "view" && coreViewAlone?.(corePadRef(pad), "tap")) out.add("l3");
        else {
          // Only a unique native View release identifies its SDL instance. Browser slots are unrelated.
          if (pair.single === "view") viewPadId = !out.has("view") && pad.index < -1 ? -pad.index - 1 : undefined;
          out.add(pair.single);
        }
      }
      if (pair.with?.size) {
        chordHeld.set(pad.index, new Set([...(chordHeld.get(pad.index) ?? []), ...pair.with]));
        coreChord?.(corePadRef(pad), "end", undefined, [...pair.with], true);
        pair.with = undefined;
      }
      menuPairs.delete(pad.index);
    }
    // Core 2.3.0: while View is held (pressed first), every other button joins its chord instead of reaching a screen.
    const chording = !!pair && viewDown && pair.single === "view" && !menuDown && menuPairs.has(pad.index);
    const joined = chording ? new Set<ChordInput>() : undefined;
    coreSpares(pad, joined);
    // Core 3.0.0: the page never sees Home or what's pressed with it. Rust strips both from its own pads; a WebView pad (no SDL)
    // reports Home itself, so while it's down nothing of that pad counts, the sticks neither (`hidden` keeps its buttons after).
    if (homeDown) continue;
    const kept = chordHeld.get(pad.index);
    if (!nativeNavigation.length && playstation) captureDown ||= !!pad.buttons[8]?.pressed; // Core 1.4.0 (2.0.0: per pad)
    for (const [i, action] of BUTTONS) {
      if (i === 8 || i === 9) continue;
      // A stick click can precede View/Menu by a frame. Like View and Menu,
      // dispatch the selected click on release only if it never formed a chord.
      if ((i === 10 || i === 11) && HOME_BUTTONS[homeShortcut].some(key => key === action)) {
        if (chord) pendingStick.delete(pad.index);
        else if (pad.buttons[i]?.pressed) pendingStick.add(pad.index);
        else if (pendingStick.delete(pad.index)) {
          const mapped = coreButton(pad, i, action); // Core: remapping
          if (mapped) out.add(mapped);
        }
        continue;
      }
      if (i === 16 && (homeShortcut || pad.mapping !== "standard")) continue;
      if (i === 16 && "__TAURI_INTERNALS__" in window) continue;
      if (hidden?.has(i)) continue;
      const b = pad.buttons[i];
      if (b && (b.pressed || b.value > 0.5)) {
        const mapped = coreButton(pad, i, action); // Core: remapping
        if (!mapped) continue;
        // Core 2.3.0: part of a View chord (a button already held before View went down stays the screen's)
        if (joined && !(held.has(mapped) && !pair?.with?.has(mapped))) { joined.add(mapped); continue; }
        // Core 3.5.0 (code check N0619): Start touched during View + A ends the chording, but A still belongs to the chord.
        if (!joined && pair?.with?.has(mapped)) continue;
        if (kept?.has(mapped)) continue; // still held from a chord
        out.add(mapped);
      }
    }
    // Core 2.4.0 (his answer, 2.3.0 tour Q6): the Steam Controller's "..." (quick access) button opens Activities, like
    // Steam's own Quick Access (held: the Activities page). SDL 3.4 reports it as MISC1, which is capture on other pads;
    // on a Valve pad it never takes a screenshot (src-tauri/src/guide.rs).
    if (!joined && coreQuickAccess(pad) && !kept?.has("r3")) out.add("r3");
    let [x = 0, y = 0, rightX = 0, rightY = 0] = coreAxes(pad); // Core 2.1.0: Core Control's deadzones
    moving ||= Math.hypot(x, y) > ANALOG_DEAD_ZONE || (pad.mapping === "standard" && Math.hypot(rightX, rightY) > .2);
    if (pad.mapping === "standard" && Math.hypot(rightX, rightY) > Math.hypot(rightStick.x, rightStick.y)) rightStick = { x: rightX, y: rightY };
    // The D-pad was read from the button table above. A two-axis editor gets
    // only the raw vector, never a second digital step past the navigation threshold.
    if (position) {
      if (x*x + y*y > position.x*position.x + position.y*position.y) {
        position.x = x;
        position.y = y;
      }
      // Core 3.4.0 (N0617): View shortcuts (buttons only; the stick is the editor's) and a chord's kept buttons still work
      // on a screen with a two-axis stick.
      if (joined || pair?.with?.size) { coreChordFrame(pad, pair!, joined); continue; }
      if (kept) for (const action of [...kept]) if (!heldOn(pad, action, x, y)) kept.delete(action);
      if (kept && !kept.size) chordHeld.delete(pad.index);
      continue;
    }
    if (joined) { // Core 2.3.0: the left stick's directions join a View chord too (View + down, held: Sleep)
      if (x < -STICK) joined.add("left");
      if (x > STICK) joined.add("right");
      if (y < -STICK) joined.add("up");
      if (y > STICK) joined.add("down");
    }
    if (joined || pair?.with?.size) { coreChordFrame(pad, pair!, joined); continue; }
    if (kept) for (const action of [...kept]) if (!heldOn(pad, action, x, y)) kept.delete(action);
    if (kept && !kept.size) chordHeld.delete(pad.index);
    if (kept?.size) {
      if (kept.has("left") || kept.has("right")) x = 0;
      if (kept.has("up") || kept.has("down")) y = 0;
    }
    if (x < -STICK) out.add("left");
    if (x > STICK) out.add("right");
    if (analog) {
      const candidate = pad.mapping === "standard" && Math.abs(rightY) > Math.abs(y) ? rightY : y;
      if (Math.abs(candidate) > Math.abs(vertical)) vertical = candidate;
    } else {
      if (y < -STICK) out.add("up");
      if (y > STICK) out.add("down");
    }
  }
  for (const index of menuPairs.keys()) if (!connected.has(index)) { endHeldShortcuts(index); menuPairs.delete(index); }
  for (const index of sparesHeld.keys()) if (!connected.has(index)) endHeldShortcuts(index);
  for (const index of chordHeld.keys()) if (!connected.has(index)) chordHeld.delete(index);
  for (const index of homeHeld) if (!connected.has(index)) homeHeld.delete(index);
  for (const index of pendingStick) if (!connected.has(index)) pendingStick.delete(index);
  for (const index of browserChordMuted.keys()) if (!connected.has(index)) browserChordMuted.delete(index);
  if (chordLatch) { // Core 2.2.0: the latch lets go once every pad has released View and Menu for a moment
    const now = performance.now();
    if (menuHeldAnywhere) chordLatch.releasedAt = null;
    else if (chordLatch.releasedAt === null) chordLatch.releasedAt = now;
    else if (now - chordLatch.releasedAt >= CHORD_SETTLE_MS) chordLatch = null;
  }
  coreCaptureButton(captureDown); // Core 1.4.0: SDL's pads are read in Rust

  // A short stick gesture may never cross the digital navigation threshold.
  moving ||= !!browserTilt && Math.hypot(browserTilt.x, browserTilt.y) > .2;
  if (moving && !stickActive) setDevice("pad");
  stickActive = moving;
  for (const index of padInputs.keys()) if (!browserPads[index]?.connected) forgetBrowserPad(index);
  if (lastPad && (!browserPads[lastPad.index]?.connected || browserPads[lastPad.index]?.id !== lastPad.id)) {
    forgetBrowserPad(lastPad.index);
  }
  if (latest) claimBrowserPad(latest);
  if (guidePressed.size) {
    if (!browserGuide || !guidePadStillConnected) {
      browserGuide = { started: performance.now(), epoch: Date.now(), opened: false, lastPressed: guidePressed, scope: guideScope };
    }
    browserGuide.lastPressed = guidePressed;
    if (!browserGuide.opened && performance.now() - browserGuide.started >= 650) {
      browserGuide.opened = true;
      fallbackGuide(true, browserGuide);
    }
  } else if (browserGuide) {
    if (!browserGuide.opened && guidePadStillConnected) fallbackGuide(false, browserGuide);
    browserGuide = undefined;
  }
  return { actions: out, vertical, viewPadId };
}

/** Core 2.3.0: a View chord's buttons, compared with last frame's: each one that joins or leaves is reported. */
function coreChordFrame(pad: NavigationGamepad, pair: { chord: boolean; with?: Set<ChordInput> }, joined: Set<ChordInput> | undefined) {
  const before = pair.with ?? new Set<ChordInput>();
  const now = joined ?? new Set<ChordInput>();
  const ref = corePadRef(pad);
  // Core 3.4.0 (N0616): noted first, so a shortcut handler that throws isn't sent the same press every frame.
  pair.with = now;
  // Core 3.4.0 (N0615): just back in front, buttons still down from before count as held, never as a new press.
  if (returningPad) return;
  for (const action of now) {
    if (before.has(action)) continue;
    pair.chord = true;
    markActivity();
    setDevice("pad");
    coreChord?.(ref, "press", action, [...now], true);
  }
  for (const action of before) if (!now.has(action)) coreChord?.(ref, "release", action, [...now], true);
}
/** Core 2.3.0: a back button pressed on its own (no View): reported as a one-button shortcut, never routed to a screen. */
function coreSpares(pad: NavigationGamepad, joined: Set<ChordInput> | undefined) {
  if (pad.index >= 0) return; // only SDL's pads report paddles
  const down = new Set<SpareButton>();
  for (const [i, spare] of SPARES) if (pad.buttons[i]?.pressed) down.add(spare);
  const before = sparesHeld.get(pad.index) ?? new Set<SpareButton>();
  if (joined) { for (const spare of down) joined.add(spare); sparesHeld.set(pad.index, down); return; }
  // Core 3.4.0 (N0615): just back in front, a back button still down from before counts as held, never as a new press.
  if (returningPad) { if (down.size) sparesHeld.set(pad.index, down); else sparesHeld.delete(pad.index); return; }
  const ref = corePadRef(pad);
  for (const spare of down) if (!before.has(spare)) { markActivity(); setDevice("pad"); coreChord?.(ref, "press", spare, [...down], false); }
  for (const spare of before) if (!down.has(spare)) coreChord?.(ref, down.size ? "release" : "end", spare, [...down], false);
  if (down.size) sparesHeld.set(pad.index, down); else sparesHeld.delete(pad.index);
}
/** Core 2.3.0: whether a button kept from a chord is still down on this pad (a button, or the left stick's direction). */
function heldOn(pad: NavigationGamepad, action: ChordInput, x: number, y: number) {
  const spare = SPARES.find(([, name]) => name === action);
  if (spare) return !!pad.buttons[spare[0]]?.pressed;
  if (action === "left" && x < -STICK || action === "right" && x > STICK || action === "up" && y < -STICK || action === "down" && y > STICK) return true;
  return BUTTONS.some(([i, base]) => {
    const b = pad.buttons[i];
    return !!b && (b.pressed || b.value > 0.5) && coreButton(pad, i, base) === action;
  });
}

// A handler that throws must not end the loop: the pad would stay dead until Aster restarts.
let lastInputError = 0;
let mainInputPolled = false;
// SDL publishes [] during gameplay. When the game closes, focus can arrive
// several frames before its first real sample. Don't replay the answer that
// just dismissed the game's dialog, even if requestAnimationFrame was paused.
let returningPad: { before: NavigationGamepad[]; until: number; sampled: boolean } | undefined;
/* An installer's dialog answers Start as Enter (app_controller.rs), and X or Y may answer it too. A press
   that closed the last window must not become Aster's menu or search when Aster comes back in front.
   Menu and View act on release, so a pair begun before the return is cancelled like a chord. */
const RETURN_GUARDED = ["a", "b", "x", "y"] as const;
function pausePad() {
  stickActive = false;
  if ((mainInputPolled || inputWindow !== window) && returningPad?.until !== Infinity) {
    returningPad = { before: nativeNavigation, until: Infinity, sampled: false };
  }
}
export const mainInputReady = () => mainInputPolled;
/** Core 3.5.0 (code check N0621): raised when a panel is bound or let go, which starts a loop of its own; a pass that began
 *  before then doesn't schedule another, so a switch inside a button handler never leaves two loops running. */
let inputLoop = 0;
function poll(t: number) {
  const loop = inputLoop;
  try {
    const listening = pollFrame(t);
    inputListening = listening;
    if (!mainInputPolled && listening && inputWindow === window) mainInputPolled = true;
  }
  catch (error) {
    if (Date.now() - lastInputError > 5000) {
      lastInputError = Date.now();
      console.error(error);
      void import("./api").then(({ api }) => api.log("error", `input handler failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`), () => {});
    }
  }
  finally { if (loop === inputLoop) scheduleInputFrame(); }
}

/** A line in aster.log about held buttons, at most one every 2 s. */
let inputLoggedAt = -Infinity;
function logInput(message: string) {
  const now = performance.now();
  if (now - inputLoggedAt < 2000) return;
  inputLoggedAt = now;
  void import("./api").then(({ api }) => api.log("info", `[ui] input: ${message}`), () => {});
}

/** Whether the last pass read the pads. The first one that does not still runs at once: it lets go of what is held. */
let inputListening = true;
let inputRest: number | undefined;
function scheduleInputFrame() {
  if (inputRest !== undefined) { window.clearTimeout(inputRest); inputRest = undefined; }
  // Behind a game Windows still calls the page visible, and asking for frames kept it awake at the refresh rate of the
  // screen to read nothing. It looks twenty times a second until the pads are its own again; focus and a sample from
  // the native side wake it at once.
  if (inputWindow === window && !window.document.hidden && !inputListening && !resumeAfterYouTubeBack && !acceptsPadInput()) {
    inputRest = window.setTimeout(() => { inputRest = undefined; poll(performance.now()); }, 50);
    return;
  }
  inputFrame = inputWindow.requestAnimationFrame(() => poll(performance.now()));
}
function wakeInput() {
  if (inputRest !== undefined) scheduleInputFrame();
}

/** Core 3.4.0 (N0614): the Nintendo A/B swap (Settings › Controllers), applied to a pad's action once. */
function coreSwapAB(action: Action): Action {
  if (!coreNintendoSwap || (action !== "a" && action !== "b") || padOwnership.owner?.profile.family !== "nintendo") return action;
  return action === "a" ? "b" : "a";
}

function pollFrame(t: number) {
  const listening = acceptsPadInput();
  if (!listening) {
    pausePad();
    // A held button cannot start a second dashboard on focus return.
    if (browserGuide) browserGuide.opened = true;
    endHeldShortcuts(); // Core 3.4.0 (N0618)
    menuPairs.clear(); chordHeld.clear(); sparesHeld.clear(); // Core: and the View chord's
  }
  const input = listening && entries.some(e => e.verticalStick.current || e.positionStick?.current) ? leadEntry() : undefined;
  const analog = input?.verticalStick.current ? input : undefined;
  const position = input?.positionStick?.current ? { x: 0, y: 0 } : undefined;
  const { actions: rawNow, vertical, viewPadId } = listening ? activeActions(!!analog, position) : { actions: new Set<Action>(), vertical: 0, viewPadId: undefined };
  const now = new Set<Action>([...rawNow].map(coreSwapAB));
  if (listening && returningPad) {
    if (returningPad.until === Infinity) returningPad.until = t + 50;
    // A real, fresh neutral report is enough to re-arm immediately. The
    // fallback window covers missing reports, never a delay on every press.
    const up = !RETURN_GUARDED.some((action) => now.has(action)) && menuPairs.size === 0;
    const freshNeutral = up && nativeNavigation.length > 0 && nativeNavigation !== returningPad.before;
    if (freshNeutral || (t >= returningPad.until && (up || returningPad.sampled))) {
      returningPad = undefined;
    } else {
      // An absent pad just before the deadline is not a physical release.
      returningPad.sampled = nativeNavigation.length > 0 || padInputs.size > 0;
      for (const action of RETURN_GUARDED) {
        if (now.has(action) && !held.get(action)?.blocked) held.set(action, { since: t, last: t, blocked: true });
      }
      for (const pair of menuPairs.values()) pair.chord = true;
    }
  }
  if (position && input) {
    const dt = lastPosition?.owner === input ? Math.min(.036, Math.max(0, t - lastPosition.at) / 1000) : 0;
    lastPosition = { owner: input, at: t };
    if (Math.hypot(position.x, position.y) > ANALOG_DEAD_ZONE) lastInput = Date.now();
    input.positionStick?.current?.(position.x, position.y, dt);
  } else lastPosition = undefined;
  // A neutral SDL sample may coexist with a live standard WebView stick.
  // Route one sample per frame. The fallback can adjust levels, never page a menu.
  const fallback = browserTilt && Math.hypot(rightStick.x, rightStick.y) <= .2 ? browserTilt : undefined;
  const tilt = fallback ?? rightStick;
  const taken = coreStick(t, tilt, listening); // Core 2.3.0: the notice flick and the page scroll
  const moved = taken ? false : repeatHorizontal(listening ? tilt.x : 0, tilt.y, t, () => rightTarget(!!fallback), wakeFromStick);
  if (moved) lastInput = Date.now();
  const canLean = !moved && !taken && listening && !analog && !position;
  const tipped = canLean && Math.hypot(tilt.x, tilt.y) > .2;
  if (tipped || stickLeaning) {
    // A selected cover can stay mounted under a menu, a game page or another tab.
    const priority = tipped ? topPriority() : -1;
    const surface = priority === Layer.modal ? "collection" : priority === Layer.overlay ? "search"
      : priority >= Layer.view && priority < Layer.page ? "view" : null;
    // Only a new tilt counts as activity. A resting offset must not keep the display awake.
    if (tipped && surface && !stickLeaning) lastInput = Date.now();
    lean(tilt.x, tilt.y, surface);
    if (tipped && !stickLeaning) logInput(`right stick: ${tilt !== rightStick || !nativeNavigation.length ? "web" : "native"}, surface=${surface}, target=${!!document.querySelector("[data-lean]")}`);
  }
  stickLeaning = tipped;
  if (deferredBrowserInput && t - deferredBrowserInput.at >= PAD_HANDOFF_MS) {
    const { claim, at } = deferredBrowserInput;
    deferredBrowserInput = undefined;
    if (!recentNativeInput || at >= recentNativeInput.at) updatePadOwnership(claimPad(padOwnership, claim, at));
  }
  if (padOwnership.pending) updatePadOwnership(settlePadClaim(padOwnership, t));
  if (lastAnalog && (lastAnalog.owner !== analog || Math.abs(vertical) <= ANALOG_DEAD_ZONE)) {
    lastAnalog.owner.verticalStick.current?.(0, 0);
    lastAnalog = null;
  }
  if (analog && Math.abs(vertical) > ANALOG_DEAD_ZONE) {
    const strength = (Math.min(1, Math.abs(vertical)) - ANALOG_DEAD_ZONE) / (1 - ANALOG_DEAD_ZONE);
    const seconds = Math.min(.04, (t - (lastAnalog?.at ?? t)) / 1000);
    if (!lastAnalog) {
      markActivity();
    } else {
      lastInput = Date.now();
    }
    analog.verticalStick.current?.(Math.sign(vertical) * strength ** 1.4, seconds);
    lastAnalog = { owner: analog, at: t };
  }
  const wasFast = repeatingPad.size > 0;
  repeatingPad.clear();
  for (const direction of DIRECTIONS) {
    const press = held.get(direction);
    if (now.has(direction) && press && !press.pointerInterrupted && t - press.since > FIRST_REPEAT) repeatingPad.add(direction);
  }
  if (wasFast !== (repeatingPad.size > 0)) {
    syncFastNavigation();
  }
  for (const action of now) {
    const h = held.get(action);
    if (!h) {
      setDevice("pad");
      // Core 3.4.0 (N0616): noted as held before the screen hears it, so a handler that throws isn't sent the press again
      // every frame.
      const press: { since: number; last: number; owner?: Entry } = { since: t, last: t };
      held.set(action, press);
      const entry = dispatch(action, false, "browserPad", "press", undefined, action === "view" ? viewPadId : undefined);
      press.owner = entry?.repeatPad.current?.(action) ? entry : undefined;
    } else if (!h.blocked && !h.pointerInterrupted && (h.owner || REPEATS.has(action)) && t - h.since > FIRST_REPEAT) {
      const heldMs = t - h.since;
      const rate = heldMs > REPEAT_ACCELERATES_AFTER ? REPEAT_FAST : REPEAT_SLOW;
      if (t - h.last >= rate) {
        if (h.owner && (!ownsHeld(h.owner) || !h.owner.repeatPad.current?.(action))) {
          logInput(`held ${action} stopped repeating: the screen that owned it ${!ownsHeld(h.owner) ? "is no longer in front" : "no longer repeats it"}`);
          h.blocked = true;
          continue;
        }
        h.last = t;
        setDevice("pad", true);
        if (HORIZONTAL_DIRECTIONS.has(action)) {
          const previousBudget = horizontalPadRepeatMs;
          horizontalPadRepeatMs = Math.min(rate, Math.max(REPEAT_FAST, REPEAT_ACCELERATES_AFTER - heldMs));
          try { dispatch(action, true, "browserPad"); }
          finally { horizontalPadRepeatMs = previousBudget; }
        } else {
          dispatch(action, true, "browserPad");
        }
      }
    }
  }
  for (const [action, h] of held) {
    if (now.has(action)) continue;
    held.delete(action);
    if (h.owner && !h.blocked && listening && ownsHeld(h.owner) &&
        h.owner.repeatPad.current?.(action)) dispatch(action, false, "browserPad", "release");
  }
  if (resumeAfterYouTubeBack && !nativeYouTubeBackHeld && !now.has("b") && !now.has("lb")) {
    // While the site closes, poll both sources even when SDL supplies normal navigation.
    const browserBackHeld = [...(window.navigator.getGamepads?.() ?? [])].some(pad => pad?.connected &&
      [pad.buttons[1], pad.buttons[4]].some(button => button?.pressed || (button?.value ?? 0) > .5));
    if (!browserBackHeld) {
      const finish = resumeAfterYouTubeBack;
      resumeAfterYouTubeBack = undefined;
      finish();
    }
  }
  return listening;
}

/** Stops any rumble still running: when Aster loses the focus the browser never ends it by itself. */
export function stopRumble() {
  const actuator = (lastPad as (Gamepad & { vibrationActuator?: { reset?: () => Promise<unknown> } }) | null)?.vibrationActuator;
  actuator?.reset?.()?.catch?.(() => {});
}
if (typeof window !== "undefined") {
  window.addEventListener("blur", stopRumble);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopRumble(); });
}

export function rumble(strong = 0.35, weak = 0.7, duration = 140) {
  const actuator = (lastPad as (Gamepad & { vibrationActuator?: { playEffect?: Function } }) | null)?.vibrationActuator;
  actuator?.playEffect?.("dual-rumble", { duration, strongMagnitude: strong, weakMagnitude: weak }).catch?.(() => {});
}

// ---- Keyboard -------------------------------------------------------------

const KEYS: Record<string, Action> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Enter: "a", " ": "a", Escape: "b", Backspace: "b",
  // Andrea, 14 Dec: no function keys, letters that mean something. S search, Z the X action, 1 and 2 the
  // tabs, 3 and 4 the categories, Tab the Control Center, A the activities, O the options. The navigation
  // menu is Esc, which already opens it from the first level. F10 stays only for a text field, where a
  // letter is typed instead.
  z: "x", s: "y", "1": "lb", "2": "rb", "3": "lt", "4": "rt",
  Tab: "home", "/": "search", a: "r3", o: "menu", F10: "menu", ContextMenu: "menu",
};
// Keys that still navigate while a text field is focused.
const TEXT_SAFE = new Set(["ArrowUp", "ArrowDown", "Escape", "Enter", "F2"]);

// ---- Mouse side buttons ---------------------------------------------------

const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;
let pointerBack = false;
let lastPointerBack = -Infinity;

/**
 * The mouse Back button (XButton1) is the B button: it replays Escape on the focused
 * element, so local Escape handlers (inline keyboard, text fields, editors) and the
 * layered "b" dispatch behave exactly as for the controller/keyboard. Forward is inert.
 * WebView2 would otherwise run its own history navigation on these buttons.
 */
function onMouseSide(e: MouseEvent) {
  if (e.button !== MOUSE_BACK && e.button !== MOUSE_FORWARD) return;
  // Cancelling pointerdown would suppress mousedown, so pointer events only stop here.
  if (!e.type.startsWith("pointer")) e.preventDefault();
  e.stopPropagation();
  if (e.type !== "mousedown" || e.button !== MOUSE_BACK || !e.isTrusted) return;
  lastPointerBack = performance.now();
  replayBack();
}

function replayBack() {
  const page = inputWindow.document;
  const target = page.activeElement ?? page.body;
  pointerBack = true;
  try {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, composed: true }));
  } finally {
    pointerBack = false;
  }
}

let lastPadPress = -Infinity;
// Core 2.2.0: Steam's Desktop layout types keys and moves the mouse for a Steam Controller; while one is connected
// those count as the controller, with its prompts (src/eternal/devices/steamKeys.ts).
// Core 2.4.0: drop() drops a Desktop-layout key that only repeats a press Core already read from the pad itself (SDL).
// Core 2.4.x: whichever arrives first (his 2.4.0 tour): "wait" holds a key back while the hook finds out, and the hook calls
// `act` if it should act after all; repeats are asked too, and follow their press (src/eternal/devices/steamKeys.ts).
type CoreSteamKeys = { seen: (e: KeyboardEvent) => void; key: (e: KeyboardEvent, typing: boolean) => boolean; pointer: () => boolean;
  drop?: (e: KeyboardEvent, typing: boolean, action: Action, act: () => void) => boolean | "act" | "drop" | "wait";
  keyUp?: (e: KeyboardEvent) => void };
let coreSteamKeys: CoreSteamKeys | null = null;
export function setCoreSteamKeys(hooks: CoreSteamKeys | null) { coreSteamKeys = hooks; }
const STEAM_DESKTOP_CLAIM: PadClaim = { key: "core:steam-desktop", profile: { family: "xbox", model: "core-steam-controller", home: "generic" } };
function coreSteamPadPress() {
  const now = performance.now();
  lastPadPress = Math.max(lastPadPress, now);
  updatePadOwnership(claimPad(padOwnership, STEAM_DESKTOP_CLAIM, now));
  setDevice("pad");
}
/** A key that arrives while a pad button is down, or right after a press, comes from the pad. */
function padSendsKeys() {
  return performance.now() - lastPadPress < PAD_HANDOFF_MS;
}

function onKey(e: KeyboardEvent) {
  if (e.isTrusted) lastRawInput = Date.now(); // Core 3.2.0: any key at all (rawIdleFor)
  // Some mouse drivers report the side buttons as Browser Back/Forward keys instead.
  if (e.key === "BrowserBack" || e.key === "BrowserForward") {
    e.preventDefault();
    e.stopImmediatePropagation();
    // A driver that sends both the button and the key must not go back twice.
    if (e.key === "BrowserBack" && !e.repeat && performance.now() - lastPointerBack > 400) replayBack();
    return;
  }
  const target = e.target as HTMLElement | null;
  const typing = (target?.tagName === "INPUT" && target.getAttribute("type") !== "range" && !target.hasAttribute("data-aster-navigation")) || target?.tagName === "TEXTAREA";
  coreSteamKeys?.seen(e); // Core 2.2.0
  if (e.isComposing || e.keyCode === 229) return;
  if (textEntryActive() && (e.key === "F1" || e.key === "Tab" || e.key === "F2")) {
    if (e.key === "F2" || textEntryBlocksHome()) {
      e.preventDefault();
      return;
    }
  }
  if (typing && e.key !== "F1" && e.key !== "Tab" && !TEXT_SAFE.has(e.key) && !(textEntryActive() && e.key === "F10")) {
    lastKeyboardOrPointerAt = performance.now();
    setDevice("keys");
    markActivity();
    return;
  }
  // Core 1.4.0: Ctrl + Shift + P is picture in picture (src/eternal/media/pipPlayer.ts).
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "p") {
    e.preventDefault();
    if (!e.repeat) corePipChord();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && e.key === "Tab")) return;
  const action = KEYS[e.key] ?? KEYS[e.key.toLowerCase()];
  if (!action) return;
  // Core 2.4.0 (2.4.x: whichever comes first, repeats too): Steam's copy of a press Core read from the pad never acts.
  const steamCopy = coreSteamKeys?.drop?.(e, typing, action, () => actOnKey(e, action, typing));
  if (steamCopy === true || steamCopy === "drop" || steamCopy === "wait") { e.preventDefault(); return; }
  actOnKey(e, action, typing);
}

function actOnKey(e: KeyboardEvent, action: Action, typing: boolean) {
  e.preventDefault();
  // The mouse stays the active device: hints and focus rings must not jump to the keyboard.
  // Nor does a pad that sends keys of its own (Steam Input's desktop layout, Windows
  // controller mappings): the hints keep showing the pad's buttons.
  if (!pointerBack && !e.repeat && coreSteamKeys?.key(e, typing)) coreSteamPadPress(); // Core 2.2.0: Steam Controller
  else if (!pointerBack && !e.repeat && !padSendsKeys()) {
    lastKeyboardOrPointerAt = performance.now();
    setDevice("keys");
  }
  // Andrea, 10 Dec (E53): a held key repeats where the screen asks for it, as a held pad button does
  // (the on-screen keyboard repeats F, Delete, as well as Q and E, which move the cursor).
  if (e.repeat && !REPEATS.has(action) && !leadEntry()?.repeatPad.current?.(action)) return;
  if (e.repeat && DIRECTIONS.has(action) && !repeatingKeys.has(action)) {
    repeatingKeys.add(action);
    syncFastNavigation();
  }
  dispatch(action, e.repeat, "interface", undefined, pointerBack ? undefined : e.key);
}

const MOUSE_IDLE_MS = 2500;
let gamingCursorDelay: number | null | undefined;
let restartPointerTimer: (() => void) | undefined;
export function configureGamingCursor(active: boolean, autoHide: boolean, idle: number) {
  gamingCursorDelay = active ? autoHide ? Math.min(5000, Math.max(250, idle || 250)) : null : undefined;
  restartPointerTimer?.();
}

function installMouseIdle(window: Window, signal: AbortSignal) {
  const document = window.document;
  const frame = document.documentElement;
  let lastX: number | undefined;
  let lastY: number | undefined;
  let timeout: number | undefined;
  let rest: number | undefined;
  const reveal = () => {
    window.clearTimeout(timeout);
    window.clearTimeout(rest);
    frame.removeAttribute("data-mouse-idle");
    frame.removeAttribute("data-mouse-rest");
  };
  let buttons = 0;
  const resetIdle = () => {
    reveal();
    if (buttons || document.hidden) return;
    // Everywhere in Aster a mouse left alone takes its pointer away; where the screen is all picture (a film,
    // the screensaver) it goes sooner, after the delay chosen in the settings.
    rest = window.setTimeout(() => { if (!document.hidden) frame.setAttribute("data-mouse-rest", ""); }, MOUSE_IDLE_MS);
    if (gamingCursorDelay === null) return;
    timeout = window.setTimeout(() => {
      if (!document.hidden && gamingCursorDelay !== null) frame.setAttribute("data-mouse-idle", "");
    }, gamingCursorDelay ?? MOUSE_IDLE_MS);
  };
  /** The mouse has not been touched: no pointer, and the timers start with its next movement. */
  const hide = () => {
    reveal();
    frame.setAttribute("data-mouse-rest", "");
    frame.setAttribute("data-mouse-idle", "");
  };
  restartPointerTimer = () => { if (!frame.hasAttribute("data-mouse-rest")) resetIdle(); };
  // Aster opens without a pointer: it appears when the mouse moves.
  hide();
  // A hidden pointer comes back for a movement meant as one, not for a mouse nudged on the sofa.
  let nudged = 0;
  let nudgedAt = 0;
  const point = (event: PointerEvent | WheelEvent) => {
    if (!event.isTrusted) return;
    if (event.type === "pointerdown" || event.type === "wheel") lastRawInput = Date.now(); // Core 3.2.0: a click or the wheel (rawIdleFor)
    // The Home composing itself after setup takes no input: the mouse doesn't even take the focus over.
    if (homeIntroPlaying()) return;
    if ("pointerType" in event && event.pointerType !== "mouse") {
      if (event.type === "pointerdown") {
        for (const press of held.values()) press.pointerInterrupted = true;
        lastKeyboardOrPointerAt = performance.now();
        showDevice("keys");
      }
      return;
    }
    // The window coming back under a mouse that is not moving reports where the pointer is: that is no movement.
    if (event.type === "pointerenter") return;
    if (event.type === "pointermove") {
      // Only the distance from where the pointer was last seen counts: the first report after the window
      // appears, or comes back, only says where the pointer is.
      const known = lastX !== undefined && lastY !== undefined;
      const travelled = known ? Math.abs(event.clientX - lastX!) + Math.abs(event.clientY - lastY!) : 0;
      lastX = event.clientX;
      lastY = event.clientY;
      if (!travelled) return;
      if (frame.hasAttribute("data-mouse-rest") || frame.hasAttribute("data-pad-cursor")) {
        const now = performance.now();
        if (now - nudgedAt > 400) nudged = 0;
        nudgedAt = now;
        nudged += travelled;
        if (nudged < 4) return;
      }
      nudged = 0;
    } else {
      lastX = event.clientX;
      lastY = event.clientY;
    }
    // A held navigation button must be released before it can reclaim focus from the mouse.
    for (const press of held.values()) press.pointerInterrupted = true;
    const steamPad = !!coreSteamKeys?.pointer(); // Core 2.2.0: a Steam Controller's trackpad keeps its prompts
    if (!steamPad) lastKeyboardOrPointerAt = performance.now();
    frame.removeAttribute("data-pad-cursor");
    frame.setAttribute("data-pointer-navigation", "");
    if (!steamPad) showDevice("keys");
    if (window === globalThis.window && event.type === "pointerdown" && (event.button === 0 || event.button === 2)) {
      showPointerRipple(event.clientX, event.clientY, event.button === 2);
    }
    buttons = event.buttons;
    resetIdle();
  };
  for (const type of ["pointermove", "pointerdown", "pointerup", "wheel"] as const) {
    window.addEventListener(type, point, { capture: true, passive: true, signal });
  }
  frame.addEventListener("pointerenter", point, { passive: true, signal });
  const leave = () => {
    buttons = 0;
    hide();
    frame.removeAttribute("data-pointer-navigation");
    lastX = lastY = undefined;
  };
  frame.addEventListener("pointerleave", leave, { signal });
  // Andrea, 11 Dec: holding left or right on the Home, the covers stopped after a while though the stick was still
  // held. Coming back to the window ended every held press, and Aster's own background windows (Discord, YouTube,
  // the curtain) take the front for an instant and give it back. Only a real absence ends a held press now.
  let blurredAt: number | undefined;
  const restorePointer = () => {
    buttons = 0;
    lastX = lastY = undefined;
    const away = blurredAt === undefined ? Infinity : performance.now() - blurredAt;
    blurredAt = undefined;
    if (away > 600) {
      if (held.size) logInput(`held ${[...held.keys()].join("+")} ended: Aster came back after ${Math.round(away)} ms away`);
      for (const press of held.values()) press.pointerInterrupted = true;
    } else if (held.size) {
      logInput(`held ${[...held.keys()].join("+")} kept: Aster was away only ${Math.round(away)} ms`);
    }
    // Coming back to Aster shows no pointer by itself: only the mouse moving does.
    hide();
  };
  window.addEventListener("focus", restorePointer, { signal });
  window.addEventListener("blur", () => { blurredAt = performance.now(); leave(); }, { signal });
  document.addEventListener("visibilitychange", () => document.hidden ? leave() : restorePointer(), { signal });
  signal.addEventListener("abort", reveal, { once: true });
}

function bindInputWindow(window: Window, signal: AbortSignal) {
  window.addEventListener("keydown", onKey, { signal });
  if (window !== globalThis.window) {
    window.addEventListener("click", pointerFeedback, { capture: true, passive: true, signal });
    window.addEventListener("contextmenu", pointerFeedback, { capture: true, passive: true, signal });
  }
  window.addEventListener("gamepaddisconnected", (event) => {
    const index = event.gamepad.index;
    guideConnections.set(index, (guideConnections.get(index) ?? 0) + 1);
    forgetBrowserPad(index);
  }, { signal });
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "auxclick"] as const) {
    window.addEventListener(type, onMouseSide, { capture: true, signal });
  }
  window.addEventListener("keyup", (event) => {
    coreSteamKeys?.keyUp?.(event); // Core 2.4.x
    const action = KEYS[event.key];
    if (action && repeatingKeys.delete(action)) syncFastNavigation();
  }, { signal });
  window.addEventListener("focus", wakeInput, { signal });
  window.addEventListener("blur", () => {
    if (inputWindow === window && !acceptsPadInput()) { guideScope++; pausePad(); }
    repeatingKeys.clear();
    repeatingPad.clear();
    syncFastNavigation();
  }, { signal });
  window.document.addEventListener("visibilitychange", () => {
    if (inputWindow === window && window.document.hidden) { guideScope++; pausePad(); }
  }, { signal });
  // Touch and mouse never go through dispatch(), but they are activity all the same:
  // without this, a tap woke the screensaver and the next idle check put it straight back.
  for (const type of ["pointerdown", "pointermove", "wheel"] as const) {
    window.addEventListener(type, markActivity, { passive: true, capture: true, signal });
  }
  installMouseIdle(window, signal);
}

export function bindPanelInput(panel: Window, ticket: number) {
  const listeners = new AbortController();
  inputWindow.cancelAnimationFrame(inputFrame);
  guideScope++;
  inputWindow = panel;
  inputPanelTicket = ticket;
  // The popup can acquire focus even before the first main-frame sample.
  pausePad();
  bindInputWindow(panel, listeners.signal);
  inputLoop++;
  scheduleInputFrame();
  return () => {
    // Core 3.5.0 (code check N0620): this binding's listeners go whatever came after it; only the binding still current
    // (same window, same ticket) hands input back to the main window.
    listeners.abort();
    if (inputWindow !== panel || inputPanelTicket !== ticket) return;
    if (!panel.closed) panel.cancelAnimationFrame(inputFrame);
    guideScope++;
    inputWindow = window;
    inputPanelTicket = undefined;
    restartPointerTimer = mainPointerTimer;
    inputLoop++;
    scheduleInputFrame();
  };
}

let mainPointerTimer: (() => void) | undefined;
let started = false;
export function startInput() {
  if (started) return;
  started = true;
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<[number, boolean]>("aster-projection-input", ({ payload }) => projectionInput(payload), { target: "main" })
    ).catch(() => {});
    for (const type of ["keydown", "keypress", "beforeinput", "pointerdown", "pointerup", "mousedown",
      "mouseup", "click", "dblclick", "auxclick", "contextmenu", "wheel"]) {
      window.addEventListener(type, shieldProjection, { capture: true, passive: false });
    }
  }
  bindInputWindow(window, new AbortController().signal);
  mainPointerTimer = restartPointerTimer;
  scheduleInputFrame();
}
