// Core 2.3.0: the one map of what every button means (his rules, 22 Dec: "we should have control rules that are consistent
// across the entire UI with a plan of action"; "Use all your fixes but allow swipe to clear notifications. Hold select for
// settings can go away too"). Board: T22ControlMap. Spec: tour22/controls.md §2 to §4.
//
// Pure data and pure functions, no React and no value imports, so node tests load it as it is. Screens bind buttons through
// `useMeanings` (./useMeanings.ts, the React hook over input.ts's useInput); hints read `hint(...)`; the Shortcuts page reads
// SHORTCUT_ACTIONS and the chord helpers. This file's exports are a stable API other parts of Core build on: add, don't rename.
import type { Action } from "../../input";

// ---- Lengths ------------------------------------------------------------------------------------------------------------

/** The only two hold lengths: a hold (the button's second meaning) and a hold to confirm, with a filling ring (anything you
 *  can't take back). Capture's hold reads HOLD_MS too (Rust: src-tauri/src/eternal/capture.rs). */
export const HOLD_MS = 600;
export const CONFIRM_MS = 1000;
export const HOLD_LENGTHS = [HOLD_MS, CONFIRM_MS] as const;
/** Let go before this and a press is a tap (a hold that changed its mind between this and the hold does nothing). */
export const TAP_LIMIT_MS = 420;
/** A sideways flick of the right stick on a notice: out past 80 % and back to rest within 0.3 s. */
export const FLICK = { past: 0.8, rest: 0.3, backWithinMs: 300 } as const;
/** A chord: View first and the other button within this, or both together. */
export const CHORD_WINDOW_MS = 500;

// ---- Meanings -----------------------------------------------------------------------------------------------------------

export type Gesture = "tap" | "hold" | "confirm" | "flick" | "double";

export type Meaning =
  | "select" | "move" | "forGood"                // A, hold A (something movable), hold A 1 s ring (an action's stronger form)
  | "back" | "closeThis"                         // B, hold B 1 s ring (a video, the launch screen, the controller test); never Home
  | "options"                                    // X, everywhere (Activities included)
  | "search" | "jarvis" | "jarvisPage"           // Y; hold Select (3.0.0: hold Y went away); tap Select on Core's screens
  | "tabs" | "subTabs" | "listEnds"              // L1/R1; L2/R2 (a second row of tabs, or else the ends of a list)
  | "orbit" | "home" | "activities" | "activitiesPage" // L3, hold L3, R3, hold R3
  | "pages" | "scroll" | "clear"                 // right stick; clear = a sideways flick on a notice (or a finger swipe)
  | "more" | "fullPage"                          // Start, hold Start (widgets)
  | "shortcutKey"                                // Home + a button (3.0.0: Home is the shortcut key, Select is Jarvis)
  | "pip" | "controlCenter" | "flip" | "windows" | "capture" | "record"
  | "playerSeek" | "playerStep";                 // inside a player: L2/R2 back/forward 10 s, L1/R1 previous/next

export type Scope =
  | "shell" | "screen" | "item" | "notice" | "inside" | "widgetCard" | "widgetInside" | "extended"
  | "sheet" | "player" | "textEntry" | "fullScreenVideo" | "tester";

export const SCOPES: readonly Scope[] = ["shell", "screen", "item", "notice", "inside", "widgetCard", "widgetInside", "extended",
  "sheet", "player", "textEntry", "fullScreenVideo", "tester"];

/** What a binding is pressed with: a pad action, the capture button (read in Rust), the right stick, a touch swipe, or a
 *  View chord (see SHORTCUT_ACTIONS). */
export type BindButton = Action | "capture" | "rightStick" | "touch" | "chord";

export interface Binding {
  button: BindButton;
  gesture: Gesture;
  scopes: readonly Scope[] | "all";
  /** The words a hint shows for it. */
  label: string;
  /** The other button of a pair that means the same thing the other way (L1 with R1, L2 with R2). */
  pair?: Action;
  /** A View chord's combination, for meanings reached that way (picture in picture). */
  combo?: string;
}

/** The one table. Every screen's buttons, hints and the Shortcuts page read this. */
export const MAP: Readonly<Record<Meaning, Binding>> = {
  select:         { button: "a", gesture: "tap", scopes: "all", label: "Select" },
  move:           { button: "a", gesture: "hold", scopes: ["widgetCard", "item"], label: "Move" },
  forGood:        { button: "a", gesture: "confirm", scopes: ["item", "widgetInside", "sheet"], label: "Hold: close fully" },
  back:           { button: "b", gesture: "tap", scopes: "all", label: "Back" },
  closeThis:      { button: "b", gesture: "confirm", scopes: ["player", "fullScreenVideo", "tester"], label: "Hold: close" },
  options:        { button: "x", gesture: "tap", scopes: ["screen", "item", "notice", "widgetCard", "widgetInside", "extended", "player"], label: "Options" },
  search:         { button: "y", gesture: "tap", scopes: ["shell", "screen", "item", "notice", "inside", "widgetCard", "widgetInside", "extended", "sheet", "player", "tester"], label: "Search" },
  // Core 3.0.0 (his map, 22 Dec: "Hold Y goes away once Select works, so Y opens search at once"): Select is Jarvis's.
  jarvis:         { button: "view", gesture: "hold", scopes: ["shell", "screen", "item", "notice", "inside", "widgetCard", "widgetInside", "extended", "sheet", "player", "fullScreenVideo"], label: "Jarvis" },
  jarvisPage:     { button: "view", gesture: "tap", scopes: ["shell"], label: "Jarvis" },
  tabs:           { button: "lb", pair: "rb", gesture: "tap", scopes: ["screen", "item", "widgetCard", "extended", "sheet"], label: "Tabs" },
  subTabs:        { button: "lt", pair: "rt", gesture: "tap", scopes: ["screen", "item"], label: "Tabs" },
  listEnds:       { button: "lt", pair: "rt", gesture: "tap", scopes: ["screen", "item", "sheet"], label: "Top / end" },
  orbit:          { button: "l3", gesture: "tap", scopes: ["shell"], label: "Orbit" },
  home:           { button: "l3", gesture: "hold", scopes: ["shell"], label: "Home" },
  activities:     { button: "r3", gesture: "tap", scopes: ["shell"], label: "Activities" },
  activitiesPage: { button: "r3", gesture: "hold", scopes: ["shell"], label: "All activities" },
  pages:          { button: "rightStick", gesture: "tap", scopes: ["widgetCard", "widgetInside", "extended", "item"], label: "Pages" },
  scroll:         { button: "rightStick", gesture: "tap", scopes: ["screen", "sheet"], label: "Scroll" },
  clear:          { button: "rightStick", gesture: "flick", scopes: ["notice"], label: "Clear" },
  more:           { button: "menu", gesture: "tap", scopes: ["screen", "item", "widgetCard", "extended"], label: "More" },
  fullPage:       { button: "menu", gesture: "hold", scopes: ["widgetCard", "extended"], label: "Full page" },
  shortcutKey:    { button: "chord", combo: "home+a", gesture: "tap", scopes: ["shell"], label: "Shortcuts" },
  pip:            { button: "chord", combo: "home+menu", gesture: "tap", scopes: ["shell"], label: "Picture in picture" },
  controlCenter:  { button: "home", gesture: "tap", scopes: ["shell"], label: "Control Center" },
  flip:           { button: "home", gesture: "double", scopes: ["shell"], label: "Game or Core" },
  windows:        { button: "home", gesture: "hold", scopes: ["shell"], label: "Windows" },
  capture:        { button: "capture", gesture: "tap", scopes: ["shell"], label: "Screenshot" },
  record:         { button: "capture", gesture: "hold", scopes: ["shell"], label: "Record" },
  playerSeek:     { button: "lt", pair: "rt", gesture: "tap", scopes: ["player"], label: "10 s" },
  playerStep:     { button: "lb", pair: "rb", gesture: "tap", scopes: ["player"], label: "Previous / next" },
};

export const MEANINGS = Object.keys(MAP) as Meaning[];

/** Meanings that share a button on the same screen because a screen has one or the other, never both: L2/R2 are a second
 *  row of tabs where the screen has one, otherwise the ends of its list. */
export const ALTERNATIVES: readonly (readonly [Meaning, Meaning])[] = [["subTabs", "listEnds"]];

/** The scopes a binding covers, with "all" spelled out. */
export function scopesOf(binding: Binding): readonly Scope[] {
  return binding.scopes === "all" ? SCOPES : binding.scopes;
}

/** The buttons a binding answers (a pair's two). */
export function buttonsOf(binding: Binding): readonly BindButton[] {
  return binding.pair ? [binding.button, binding.pair] : [binding.button];
}

/** The reverse lookup: what a press means here. `prefer` picks between ALTERNATIVES (the meanings the screen handles);
 *  without one that matches, the second of the pair. */
export function meaningOf(button: BindButton, gesture: Gesture, scope: Scope, prefer?: (meaning: Meaning) => boolean): Meaning | undefined {
  const found = MEANINGS.filter((meaning) => {
    const binding = MAP[meaning];
    return binding.gesture === gesture && buttonsOf(binding).includes(button) && scopesOf(binding).includes(scope);
  });
  if (found.length <= 1) return found[0];
  // An alternative the screen handles wins; otherwise the fallback (L2/R2: the ends of a list), listed last.
  return (prefer && found.find(prefer)) || found[found.length - 1];
}

/** Which side of a pair a press was: -1 for the first (L1, L2), 1 for the second (R1, R2), 0 for a lone button. */
export function sideOf(meaning: Meaning, button: BindButton): -1 | 0 | 1 {
  const binding = MAP[meaning];
  if (!binding.pair) return 0;
  return button === binding.pair ? 1 : -1;
}

/** The hold length for a gesture (0 for a tap). */
export function holdMsOf(gesture: Gesture): number {
  return gesture === "hold" ? HOLD_MS : gesture === "confirm" ? CONFIRM_MS : 0;
}

// ---- His two kept exceptions, and what isn't a menu ---------------------------------------------------------------------

/** His two kept exceptions (22 Dec), each with its reason; the tests allow exactly these. */
export const EXCEPTIONS = [
  { scope: "textEntry", file: "src/components/Keyboard.tsx", buttons: ["x", "y", "lb", "rb", "menu"], why: "Typing: X deletes, Y space, L1/R1 cursor, Start enters" },
  { scope: "fullScreenVideo", file: "src/eternal/media/PipBigInput.tsx", buttons: ["left", "right", "lb", "rb", "a"], why: "Full-screen video: skip and pause" },
  { scope: "fullScreenVideo", file: "src/views/CinemaPlayer.tsx", buttons: ["left", "right", "lb", "rb", "a"], why: "Full-screen video: skip and pause" },
  { scope: "fullScreenVideo", file: "src/eternal/media/MediaViewer.tsx", buttons: ["left", "right", "lb", "rb", "a"], why: "Full-screen video (clips)" },
] as const;

/** Core 2.5.0 (his rule, 22 Dec: "Orbit and activities should be openable from ALL pages"): L3 and R3 reach the shell
 *  (shellButtons.ts) before any screen. Only these keep them: the review's exceptions, signed off 22 Dec 6:25 PM ET.
 *  Core 3.0.0 (Q1, his answer 23 Dec: "put in player widget"): full-screen video no longer keeps them; Core opens over it and
 *  the video moves into the Player widget (overVideo.ts fires the events, the media worker moves it). */
export const SHELL_BUTTON_KEEPERS = [
  { scope: "textEntry", why: "Typing: the keyboard's Caps Lock (L3) and a field's own use" },
  { scope: "tester", why: "Core Control's button tester has to test L3 and R3" },
  { scope: "boot", why: "Boot, setup, the update screen and the launch animation: short, and before or between screens" },
] as const;
export type ShellKeeper = typeof SHELL_BUTTON_KEEPERS[number]["scope"];
/** The words the log uses for a keeper ("R3 kept by typing"). */
export const KEEPER_WORDS: Readonly<Record<ShellKeeper, string>> = {
  textEntry: "typing", tester: "the button tester", boot: "the launch animation",
};
/** Pure: who keeps L3 and R3 now, or undefined when they go to Orbit and Activities. Typing first (a field over the tester). */
export function shellButtonKeeper(now: Readonly<Partial<Record<ShellKeeper, boolean>>>): ShellKeeper | undefined {
  return SHELL_BUTTON_KEEPERS.find(({ scope }) => now[scope])?.scope;
}

/** Not menus: they read every button by design (the tester and a game). Listed so the scan skips them, not as exceptions. */
export const TAKES_EVERY_BUTTON = ["src/eternal/control/check/CheckPage.tsx", "src/eternal/control/ControlWidget.tsx"] as const;

// ---- Pads with fewer buttons (controls.md §3d) --------------------------------------------------------------------------

/** What stands in for a button a pad lacks, as a hint shows it (pad kinds are src/eternal/control/pads/*.ts). On pads
 *  with no stick to click, View stands in for L3: tap Orbit, hold Home. */
export const STAND_INS: Readonly<Record<string, Partial<Record<Action | "holdL3", string>>>> = {
  // The 8BitDo 64 and GameCube pads' − is View (their drawings don't name it yet), and the GameCube's ZL is L1 (T22ControlMap).
  n64: { x: "C down", y: "C up", l3: "−", rt: "hold ↓", view: "−" },
  wiimote: { x: "1", y: "2", lb: "− + ←", rb: "− + →", l3: "−", r3: "− + ↑" },
  gamecube: { l3: "−", lb: "ZL", view: "−" },
};
/** Stand-ins every pad has, so they never feel pad-specific: View + ↑ is R3 (Activities; held, its page). */
export const UNIVERSAL_STAND_INS: Readonly<Partial<Record<Action, string>>> = { r3: "view+up" };
/** Pad kinds with no stick to click: View is their L3 there (tap Orbit). Core 3.0.0: holding it is Jarvis, as on every pad
 *  (his map: "Holding it changes from the Home page to Jarvis"). */
export const NO_STICK_CLICK = ["wiimote", "gamecube", "n64"] as const;
/** Chords taken by stand-ins: never a shortcut. */
export const STAND_IN_CHORDS = ["view+up", "view+left", "view+right"] as const;

// ---- Shortcuts (controls.md §3) -----------------------------------------------------------------------------------------

/** A button that can be part of a shortcut: a pad action, or a spare button only some pads have (Steam Controller L4/L5/
 *  R4/R5, 8BitDo back buttons P1/P2). */
export type ChordButton = Action | "l4" | "l5" | "r4" | "r5" | "p1" | "p2";
export const SPARE_BUTTONS: readonly ChordButton[] = ["l4", "l5", "r4", "r5", "p1", "p2"];
export type ChordGesture = "tap" | "hold" | "confirm";
export interface Chord { buttons: readonly ChordButton[]; gesture: ChordGesture }

export type ShortcutId =
  | "pip" | "jarvis" | "lastGame" | "screenshot" | "record" | "mute" | "previousTrack" | "nextTrack" | "sleep"
  | "settings" | "fpsOverlay" | "quickSettings" | "controlCenter" | "activities" | "orbit" | "home" | "playPause" | "micMute";

export interface ShortcutAction {
  id: ShortcutId;
  label: string;
  /** Core's default combination, written as comboKey() writes it. */
  defaultCombo?: string;
  /** Whether it works over a game unless he changes it. */
  inGames: boolean;
}

/** The fixed list of what a shortcut can do (Core's actions, not free text).
 *  Core 3.0.0 (his map, signed off 22 Dec 2026 9:29 PM ET: "approved"): Home is the shortcut key and every default works
 *  everywhere, games included. Home + A screenshot (hold: record), Home + B your mic (hold: all sound), Home + X your last
 *  suspended game, Home + Y play or pause, Home + L1 / R1 the previous or next song, Home + Start picture in picture. Home + L2
 *  / R2 stays the volume (read in Rust, not a row here). Jarvis is Select's now (hold it), and Sleep stays in the Control Center. */
export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  { id: "pip", label: "Picture in picture", defaultCombo: "home+menu", inGames: true },
  { id: "jarvis", label: "Talk to Jarvis", inGames: true },
  { id: "lastGame", label: "Your last suspended game", defaultCombo: "home+x", inGames: true },
  { id: "screenshot", label: "Screenshot", defaultCombo: "home+a", inGames: true },
  { id: "record", label: "Record a clip", defaultCombo: "home+a@hold", inGames: true },
  { id: "mute", label: "Mute all sound", defaultCombo: "home+b@confirm", inGames: true },
  { id: "previousTrack", label: "Previous song", defaultCombo: "home+lb", inGames: true },
  { id: "nextTrack", label: "Next song", defaultCombo: "home+rb", inGames: true },
  { id: "sleep", label: "Sleep", inGames: false },
  { id: "settings", label: "Settings", inGames: false },
  { id: "fpsOverlay", label: "FPS overlay on or off", inGames: true },
  { id: "quickSettings", label: "Quick settings", inGames: false },
  { id: "controlCenter", label: "Control Center", inGames: false },
  { id: "activities", label: "Activities", inGames: false },
  { id: "orbit", label: "Orbit", inGames: false },
  { id: "home", label: "Home", inGames: false },
  { id: "playPause", label: "Play or pause", defaultCombo: "home+y", inGames: true },
  { id: "micMute", label: "Mute your mic", defaultCombo: "home+b", inGames: true },
];
/** The rounds of new defaults his saved table has had (eternal settings' shortcutDefaults counts them). 2.5.0's round 1 was
 *  play or pause and round 2 Mute your mic; 3.0.0 retires the rounds' additions and moves (upgradeShortcuts, gone): round 3
 *  moves his whole table to Home once (homeTable below). */
export const SHORTCUT_DEFAULT_ROUNDS: readonly (readonly ShortcutId[])[] = [[], ["playPause"], ["micMute"], []];
/** Core 3.0.0: the round that moves his table to Home (homeTable below), in place of the earlier rounds' additions. */
export const HOME_ROUND = 3;
/** Core 2.5.0 (his 2.4.0 tour: View + R2 skipped three songs): the same shortcut never runs twice within this. */
export const SHORTCUT_REPEAT_MS = 250;
/** Pure: a guard that answers true when a shortcut may run now, false when the same one ran under SHORTCUT_REPEAT_MS ago. */
export function createRepeatGuard(ms: number = SHORTCUT_REPEAT_MS) {
  const last = new Map<string, number>();
  return (id: string, now: number): boolean => {
    const before = last.get(id);
    if (before !== undefined && now - before < ms) return false;
    last.set(id, now);
    return true;
  };
}

type SavedShortcuts = Readonly<Record<string, { action: string; inGames: boolean }>>;

/** The slot a combination takes: a tap is its own, while a 0.6 s hold and a 1 s hold of the same buttons are one slot (the
 *  first to fire would hide the other). */
export function comboSlot(combo: string): string {
  const [buttons, gesture = "tap"] = combo.split("@");
  return gesture === "tap" ? buttons : `${buttons}@held`;
}
/** Pure: whether `combo`'s slot is free in a table. */
export function comboFree(table: SavedShortcuts, combo: string): boolean {
  const slot = comboSlot(combo);
  return !Object.keys(table).some((taken) => comboSlot(taken) === slot);
}

const CHORD_ORDER: readonly ChordButton[] = ["home", "view", "menu", "a", "b", "x", "y", "lb", "rb", "lt", "rt", "l3", "r3", "up", "down", "left",
  "right", "l4", "l5", "r4", "r5", "p1", "p2", "search"];

/** A chord written as text: buttons joined with "+" (Home first), then "@hold" or "@confirm" for a held one. */
export function comboKey(chord: Chord): string {
  const buttons = [...new Set(chord.buttons)].sort((a, b) => CHORD_ORDER.indexOf(a) - CHORD_ORDER.indexOf(b));
  return buttons.join("+") + (chord.gesture === "tap" ? "" : `@${chord.gesture}`);
}

export function parseCombo(text: string): Chord | undefined {
  const [list, gesture = "tap"] = text.trim().toLowerCase().split("@");
  if (gesture !== "tap" && gesture !== "hold" && gesture !== "confirm") return undefined;
  const buttons = list.split("+").filter(Boolean) as ChordButton[];
  if (!buttons.length || buttons.some((button) => !CHORD_ORDER.includes(button))) return undefined;
  return { buttons, gesture };
}

// ---- Home's map (3.0.0) ------------------------------------------------------------------------------------------------

/** The buttons Home + one of them can be a Core shortcut on (his map's Core kind: buttons for Core). Core 3.1.0: L3 is the
 *  shortcut list's now (his answer, 23 Dec: "the shortcut list opens on Home + L3"). */
export const CORE_KIND_BUTTONS: readonly ChordButton[] = ["a", "b", "x", "y", "lb", "rb", "menu"];
/** Home + these mean something fixed, so no shortcut can take them: the volume (L2/R2, read in Rust), Jarvis (Select),
 *  mouse mode (R3, Aster 1.1's mouse and keyboard anywhere, read in guide.rs; 3.3.0), the house (the D-pad, once his lights are in), and (3.1.0) the shortcut list
 *  (L3; Home + Start held on pads with no stick to click, SHORTCUT_LIST_HELD). */
export const HOME_FIXED: Readonly<Partial<Record<ChordButton, "volume" | "jarvis" | "mouse" | "later" | "list">>> = {
  lt: "volume", rt: "volume", view: "jarvis", r3: "mouse", up: "later", down: "later", left: "later", right: "later", l3: "list",
};
/** Core 3.1.0 (A4): the shortcut list's press. Home + L3; on pads with no stick to click (NO_STICK_CLICK), Home + Start held
 *  (a slot of its own beside Home + Start's tap, picture in picture). Rust reads both (src-tauri/src/eternal/shortcuts.rs
 *  LIST_TAP and LIST_HELD), so neither is ever a row of his table. */
export const SHORTCUT_LIST_TAP = "home+l3";
export const SHORTCUT_LIST_HELD = "home+menu@hold";

/** Why a combination can't be a shortcut, or undefined when it can. Core 3.0.0: Home and one Core button, or a back button
 *  alone (only some pads have them). Select is Jarvis's; Home + L2/R2 is the volume; R3 is mouse mode; the D-pad waits for later. */
export function comboProblem(text: string): "single" | "home" | "standIn" | "noView" | "invalid" | "noHome" | "select" | "volume" | "mouse" | "later" | "list" | "many" | undefined {
  const chord = parseCombo(text);
  if (!chord) return "invalid";
  const spares = chord.buttons.filter((button) => SPARE_BUTTONS.includes(button));
  if (chord.buttons.length === 1) return spares.length ? undefined : chord.buttons[0] === "home" ? "home" : "single";
  if (chord.buttons.includes("search")) return "invalid";
  if (!chord.buttons.includes("home")) return chord.buttons.includes("view") ? "select" : "noHome";
  const others = chord.buttons.filter((button) => button !== "home");
  if (others.length > 1) return "many";
  const fixed = HOME_FIXED[others[0]];
  if (fixed === "list" || comboSlot(comboKey(chord)) === comboSlot(SHORTCUT_LIST_HELD)) return "list";
  if (fixed === "volume") return "volume";
  if (fixed === "jarvis") return "select";
  if (fixed === "mouse") return "mouse";
  if (fixed === "later") return "later";
  if (!CORE_KIND_BUTTONS.includes(others[0]) && !SPARE_BUTTONS.includes(others[0])) return "invalid";
  return undefined;
}

/** Plain words for comboProblem's answers, for the Shortcuts page. */
export const COMBO_PROBLEM_WORDS: Readonly<Record<NonNullable<ReturnType<typeof comboProblem>>, string>> = {
  single: "One button alone already means something. Hold Home and press another.",
  home: "Home alone already opens the Control Center. Hold it and press another button.",
  standIn: "That one stands in for a button smaller pads lack.",
  noView: "A shortcut starts with Home.",
  noHome: "A shortcut starts with Home.",
  select: "Select is Jarvis's: hold it to talk.",
  volume: "Home with L2 or R2 is your volume.",
  mouse: "Home with R3 is the mouse and keyboard mode.",
  later: "That one waits for your lights.",
  list: "That one opens the list of every shortcut.",
  many: "Home and one button.",
  invalid: "Those buttons can't be read.",
};

/** The game shortcuts on the sticks (his map, ScStick and ScLeft): Home + right stick for emulators, Home + left stick for
 *  PC games. Fixed, one per direction; the ids are the ingame worker's (src/eternal/ingame/actions.ts). */
export const STICK_SHORTCUTS = [
  { stick: "right", direction: "up", id: "emu.save", label: "Save your place" },
  { stick: "right", direction: "down", id: "emu.load", label: "Load, held" },
  { stick: "right", direction: "right", id: "emu.ffToggle", label: "Fast-forward" },
  { stick: "right", direction: "left", id: "emu.rewind", label: "Rewind, held" },
  { stick: "left", direction: "up", id: "pc.clip30", label: "Save last 30 seconds" },
  { stick: "left", direction: "down", id: "pc.gameMute", label: "Game sound off or on" },
  { stick: "left", direction: "right", id: "pc.lossless", label: "Lossless Scaling" },
  { stick: "left", direction: "left", id: "pc.fps", label: "FPS counter" },
] as const;
export type StickShortcut = typeof STICK_SHORTCUTS[number];
/** Pure: the game shortcut a stick's direction runs, or undefined. */
export function stickShortcut(stick: "left" | "right", direction: "up" | "down" | "left" | "right"): StickShortcut | undefined {
  return STICK_SHORTCUTS.find((item) => item.stick === stick && item.direction === direction);
}
/** Pure (his map: "If you pick the wrong stick, nothing runs. The dial is dimmed and names the other"): the stick a game
 *  wants, emulators the right one and PC games the left. */
export function stickFor(emulated: boolean): "left" | "right" { return emulated ? "right" : "left"; }

/** Home's own presses (no shortcut can take them). */
export const HOME_PRESSES = [
  { press: "Tap Home", does: "Control Center" },
  { press: "Tap Home twice", does: "Swap the game and Core" },
  { press: "Hold Home, then let go", does: "Your open windows" },
  // Core 3.3.0 (tour32 F-screencontrols, his "Lock in both"): the same double press, while the monitor is on.
  { press: "Tap Home twice", does: "Move the controller to the other screen (with the monitor on)" },
  // Core 3.4.0 (board M34Keys): fixed, over a game only (src-tauri/src/eternal/shortcuts.rs GAME_KEYBOARD).
  { press: "Hold Home + Y over a game", does: "Core's keyboard over the game" },
] as const;

/** What Steam does with Home while its "Enable Guide Button Chords for controllers" is on (the plan's table, from Steam's
 *  own button files): each of these would clash with Core's Home shortcuts, which is why Core turns Steam's switch off and
 *  pauses Home + a button while it's on (src-tauri/src/eternal/home_keys.rs). */
export const STEAM_GUIDE_CHORDS: readonly { combo: string; does: string }[] = [
  { combo: "home+b@confirm", does: "closes the game" }, { combo: "home+y", does: "turns the controller off" },
  { combo: "home+lb", does: "clicks the mouse" }, { combo: "home+rb", does: "clicks the mouse (a screenshot on a Steam Controller)" },
  { combo: "home+lt", does: "opens the magnifier" }, { combo: "home+rt", does: "takes a Steam screenshot" },
];

/** One press anything in Core answers: a combination (comboKey's form) and who answers it. */
export type Press = { combo: string; who: string };

/** Pure: every press Core answers on its own screens and in games, from the map, Home's own presses, the shortcut table, the
 *  sticks and Select. The clash check (shortcutClashes) and the Shortcuts page's Check read it. */
export function allPresses(table: Readonly<Record<string, { action: string }>>): Press[] {
  const out: Press[] = [];
  for (const meaning of MEANINGS) {
    const binding = MAP[meaning];
    if (binding.button === "chord" || binding.button === "rightStick" || binding.button === "touch" || binding.button === "capture") continue;
    if (binding.button === "home") { out.push({ combo: `home${binding.gesture === "tap" ? "" : `@${binding.gesture}`}`, who: `screen:${meaning}` }); continue; }
    for (const button of buttonsOf(binding)) {
      const gesture = binding.gesture === "hold" ? "@hold" : binding.gesture === "confirm" ? "@confirm" : binding.gesture === "double" ? "@double" : "";
      out.push({ combo: `${button}${gesture}`, who: `screen:${meaning}` });
    }
  }
  out.push({ combo: "home+lt", who: "fixed:volume" }, { combo: "home+rt", who: "fixed:volume" }, { combo: "home+view", who: "fixed:jarvis" });
  out.push({ combo: SHORTCUT_LIST_TAP, who: "fixed:shortcutList" }, { combo: SHORTCUT_LIST_HELD, who: "fixed:shortcutList" }); // 3.1.0 (A4)
  for (const stick of STICK_SHORTCUTS) out.push({ combo: `home+${stick.stick}stick-${stick.direction}`, who: `stick:${stick.id}` });
  for (const [combo, entry] of Object.entries(table)) out.push({ combo, who: `shortcut:${entry.action}` });
  for (const standIn of STAND_IN_CHORDS) out.push({ combo: standIn, who: "standIn" });
  return out;
}

/** Pure: what clashes. Two presses on the same place (map.ts comboSlot: a 0.6 s and a 1 s hold of the same buttons are one
 *  place); a shortcut that can't be one (comboProblem); a screen's meanings that share a button, gesture and scope (bar the
 *  L2/R2 alternatives, which the map test checks); and, with Steam's chord switch on, every Home shortcut Steam also answers.
 *  The test runs it before every build (map.test.mjs); the Shortcuts page's Check shows it on his PC. */
export function shortcutClashes(table: Readonly<Record<string, { action: string }>>, steamChordsOn = false): string[] {
  const out: string[] = [];
  for (const combo of Object.keys(table)) {
    const why = comboProblem(combo);
    if (why) out.push(`${combo}: ${why}`);
  }
  const seen = new Map<string, string>();
  for (const press of allPresses(table)) {
    if (press.who.startsWith("screen:")) continue; // screens share buttons by scope; the map test checks those
    const slot = comboSlot(press.combo);
    const before = seen.get(slot);
    if (before && before !== press.who) out.push(`${press.combo}: ${before} and ${press.who}`);
    else seen.set(slot, press.who);
  }
  // No shortcut may be a single button a screen already answers (a back button alone is fine: no screen reads one).
  const screens = new Set(allPresses({}).filter((press) => press.who.startsWith("screen:")).map((press) => comboSlot(press.combo)));
  for (const combo of Object.keys(table)) if (screens.has(comboSlot(combo))) out.push(`${combo}: a screen's own button`);
  if (steamChordsOn) {
    for (const steam of STEAM_GUIDE_CHORDS) {
      const mine = Object.keys(table).find((combo) => comboSlot(combo) === comboSlot(steam.combo) || combo.split("@")[0] === steam.combo.split("@")[0]);
      if (mine) out.push(`${mine}: Steam ${steam.does} on the same press`);
    }
  }
  return out;
}

/** Pure (3.0.0, his "Everything then moves to Home"): his saved table moved to Home once. Core's Home defaults; a back button
 *  alone that he set stays his. View combinations go (Select is Jarvis's now): `notes` names each, for the log. */
export function homeTable(saved: Readonly<Record<string, { action: string; inGames: boolean }>>): { table: Record<string, { action: string; inGames: boolean }>; notes: string[] } {
  const table: Record<string, { action: string; inGames: boolean }> = { ...defaultShortcuts() };
  const notes: string[] = [];
  for (const [combo, entry] of Object.entries(saved)) {
    const chord = parseCombo(combo);
    if (chord && !chord.buttons.includes("view") && !comboProblem(combo) && comboFree(table, combo) && !chord.buttons.includes("home")) {
      table[combo] = entry; // a back button alone
      notes.push(`kept ${entry.action} on ${combo}`);
      continue;
    }
    if (chord?.buttons.includes("home") && !comboProblem(combo)) {
      // Already on Home (a test build): his choice wins over the default on that place.
      for (const key of Object.keys(table)) if (comboSlot(key) === comboSlot(combo)) delete table[key];
      table[combo] = entry;
      notes.push(`kept ${entry.action} on ${combo}`);
      continue;
    }
    notes.push(`${entry.action} left ${combo} (Select is Jarvis's now)`);
  }
  return { table, notes };
}

/** The buttons of a combination, written for people (View + Y; Hold View + B for a held one). */
export function comboWords(text: string, names: Partial<Record<ChordButton, string>> = {}): string {
  const chord = parseCombo(text);
  if (!chord) return text;
  const name = (button: ChordButton) => names[button] ?? BUTTON_WORDS[button] ?? button.toUpperCase();
  const joined = chord.buttons.map(name).join(" + ");
  return chord.gesture === "tap" ? joined : `Hold ${joined}`;
}

/** A combination as the log writes it: "View+B tap", "View+B hold". */
export function comboLogWords(text: string): string {
  const chord = parseCombo(text);
  if (!chord) return text;
  return `${chord.buttons.map((button) => BUTTON_WORDS[button] ?? button.toUpperCase()).join("+")} ${chord.gesture === "tap" ? "tap" : "hold"}`;
}

// ---- Emulators in front (2.5.0) -------------------------------------------------------------------------------------------

/** The emulators Core writes its Select scheme into (emulator_hotkeys.rs: RetroArch, DuckStation, PCSX2, PPSSPP, Dolphin),
 *  by the start of their program's name. They read Select + L2/R2/R1/L1 as their own hotkeys. src-tauri/src/eternal/
 *  shortcuts.rs keeps the same list (EMULATORS). */
export const EMULATOR_PROGRAMS: readonly (readonly [string, string])[] = [
  ["retroarch", "RetroArch"], ["duckstation", "DuckStation"], ["pcsx2", "PCSX2"], ["ppsspp", "PPSSPP"], ["dolphin", "Dolphin"],
];
/** Pure: the emulator whose program this is (a path or a file name), or undefined. */
export function emulatorOf(exe: string | null | undefined): string | undefined {
  const file = (exe ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return EMULATOR_PROGRAMS.find(([start]) => file.startsWith(start))?.[1];
}
/** The music shortcuts: View + L2, R2 and R1 by default, which emulators read as Select + L2/R2/R1. */
export const MUSIC_SHORTCUTS: readonly ShortcutId[] = ["previousTrack", "nextTrack", "playPause"];
/** Pure (2.5.0): the emulator that keeps a music shortcut off while it's in front, or undefined when the shortcut may run. */
export function musicShortcutOff(id: ShortcutId, frontExe: string | null | undefined): string | undefined {
  return MUSIC_SHORTCUTS.includes(id) ? emulatorOf(frontExe) : undefined;
}

// ---- Create on a PlayStation pad (2.5.0) ----------------------------------------------------------------------------------

/** Pure: Create is the emulators' Select and Core's capture button. A press another button joins is a combination, never a
 *  screenshot or a clip: the first button that joined (SDL's numbers, the triggers as "lt"/"rt"), or undefined when Create
 *  is alone. Rust's create_joined (shortcuts.rs) is the one that runs; this is its mirror for the tests. */
export function createJoined(createDown: boolean, others: readonly string[]): string | undefined {
  return createDown ? others.find((button) => button !== "create" && button !== "home" && button !== "mic") : undefined;
}

// ---- Select (View) held for Jarvis (2.5.0) -------------------------------------------------------------------------------

/** How long View is held alone before Jarvis listens: the longer hold (the map's CONFIRM_MS). */
export const SELECT_TALK_MS = HOLD_MS;
/** Pure: whether holding View alone talks to Jarvis on this pad, here. Core 3.0.0 (his map: "Hold Select: talk to Jarvis
 *  until you let go", everywhere): every pad, Core's screens and games (over a game Rust reads it, home_keys.rs SelectGate).
 *  On a pad with no stick to click a held − was Home; it's Jarvis now ("Holding it changes from the Home page to Jarvis"). */
export function selectTalks(_padKind: string, _where: "core" | "game"): boolean {
  return true;
}

export const BUTTON_WORDS: Readonly<Partial<Record<ChordButton, string>>> = {
  home: "Home", view: "Select", menu: "Start", a: "A", b: "B", x: "X", y: "Y", lb: "L1", rb: "R1", lt: "L2", rt: "R2", l3: "L3", r3: "R3",
  up: "↑", down: "↓", left: "←", right: "→", l4: "L4", l5: "L5", r4: "R4", r5: "R5", p1: "P1", p2: "P2",
};

/** Core's default shortcuts, keyed by combination. */
export function defaultShortcuts(): Record<string, { action: ShortcutId; inGames: boolean }> {
  const out: Record<string, { action: ShortcutId; inGames: boolean }> = {};
  for (const action of SHORTCUT_ACTIONS) if (action.defaultCombo) out[action.defaultCombo] = { action: action.id, inGames: action.inGames };
  return out;
}

// ---- The right-stick flick (the swipe that clears a notice) -------------------------------------------------------------

export type StickSample = { t: number; x: number; y?: number };

/** A reader fed every frame's right stick; it answers -1 or 1 once, when a flick to that side comes back to rest, else 0.
 *  A slow lean, a push that stays out, an up/down push and a push under FLICK.past are not flicks. */
export function createFlickReader() {
  let start: number | undefined;
  let peak = 0;
  let peakY = 0;
  return (sample: StickSample): -1 | 0 | 1 => {
    const x = sample.x, y = sample.y ?? 0;
    const out = Math.abs(x) > FLICK.rest || Math.abs(y) > FLICK.rest;
    if (out) {
      if (start === undefined) { start = sample.t; peak = 0; peakY = 0; }
      if (Math.abs(x) > Math.abs(peak)) peak = x;
      if (Math.abs(y) > Math.abs(peakY)) peakY = y;
      return 0;
    }
    if (start === undefined) return 0;
    const took = sample.t - start;
    const side = peak;
    const vertical = Math.abs(peakY);
    start = undefined;
    peak = 0;
    peakY = 0;
    if (Math.abs(side) < FLICK.past || took > FLICK.backWithinMs || vertical >= Math.abs(side)) return 0;
    return side < 0 ? -1 : 1;
  };
}

/** Pure: the first flick in a run of right-stick samples (time in ms), -1 or 1, or 0 for none. */
export function isFlick(samples: readonly StickSample[]): -1 | 0 | 1 {
  const read = createFlickReader();
  for (const sample of samples) {
    const side = read(sample);
    if (side) return side;
  }
  return 0;
}

/** A finger's sideways swipe on a row (touch screen or trackpad): far enough and mostly sideways. Pixels in, side out. */
export function isSwipe(dx: number, dy: number, width: number): -1 | 0 | 1 {
  if (Math.abs(dx) < Math.max(48, width * .28) || Math.abs(dy) > Math.abs(dx) * .6) return 0;
  return dx < 0 ? -1 : 1;
}

// ---- Hints --------------------------------------------------------------------------------------------------------------

/** The glyphs a hint can show (components/Glyph.tsx's Button). */
export type HintButton = "a" | "b" | "x" | "y" | "lb" | "rb" | "lt" | "rt" | "menu" | "home" | "view" | "dpad" | "dpadx" | "dpaddown" | "stick" | "r3" | "l3";
export type MeaningHint = [HintButton | [HintButton, HintButton], string];

const GLYPH: Partial<Record<BindButton, HintButton>> = {
  a: "a", b: "b", x: "x", y: "y", lb: "lb", rb: "rb", lt: "lt", rt: "rt", menu: "menu", home: "home", view: "view", r3: "r3", l3: "l3",
  rightStick: "r3",
};

/** A footer hint for a meaning, from the map: [glyph or pair, label]. A held meaning's words say so. */
export function hint(meaning: Meaning, label?: string): MeaningHint {
  const binding = MAP[meaning];
  const first = GLYPH[binding.button] ?? "a";
  const second = binding.pair ? GLYPH[binding.pair] : undefined;
  const words = label ?? binding.label;
  const held = binding.gesture === "hold" && !/^hold/i.test(words) ? `Hold: ${words}` : words;
  return [second ? [first, second] : first, meaning === "clear" ? `◀▶ ${words}` : held];
}

/** True when a hint's label is the map's own for that button (the slim footer shows only the unusual ones). */
export function usualHint(button: HintButton, label: string): boolean {
  return MEANINGS.some((meaning) => {
    const binding = MAP[meaning];
    return GLYPH[binding.button] === button && binding.label.toLowerCase() === label.toLowerCase();
  });
}
