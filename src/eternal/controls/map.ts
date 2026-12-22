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
  | "search" | "jarvis"                          // Y, hold Y
  | "tabs" | "subTabs" | "listEnds"              // L1/R1; L2/R2 (a second row of tabs, or else the ends of a list)
  | "orbit" | "home" | "activities" | "activitiesPage" // L3, hold L3, R3, hold R3
  | "pages" | "scroll" | "clear"                 // right stick; clear = a sideways flick on a notice (or a finger swipe)
  | "more" | "fullPage"                          // Start, hold Start (widgets)
  | "shortcutKey"                                // View + a button (no hold View)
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
  jarvis:         { button: "y", gesture: "hold", scopes: ["shell", "screen", "item", "notice", "inside", "widgetCard", "widgetInside", "extended", "sheet", "player", "fullScreenVideo"], label: "Jarvis" },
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
  shortcutKey:    { button: "view", gesture: "tap", scopes: ["shell"], label: "Shortcuts" },
  pip:            { button: "chord", combo: "view+menu", gesture: "tap", scopes: ["shell"], label: "Picture in picture" },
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

/** Not menus: they read every button by design (the tester and a game). Listed so the scan skips them, not as exceptions. */
export const TAKES_EVERY_BUTTON = ["src/eternal/control/Tester.tsx", "src/eternal/control/ControlWidget.tsx"] as const;

// ---- Pads with fewer buttons (controls.md §3d) --------------------------------------------------------------------------

/** What stands in for a button a pad lacks, as a hint shows it (pad kinds are src/eternal/control/pads/*.ts). On pads
 *  with no stick to click, View stands in for L3: tap Orbit, hold Home. */
export const STAND_INS: Readonly<Record<string, Partial<Record<Action | "holdL3", string>>>> = {
  // The 8BitDo 64 and GameCube pads' − is View (their drawings don't name it yet), and the GameCube's ZL is L1 (T22ControlMap).
  n64: { x: "C down", y: "C up", l3: "−", holdL3: "hold −", rt: "hold ↓", view: "−" },
  wiimote: { x: "1", y: "2", lb: "− + ←", rb: "− + →", l3: "−", holdL3: "hold −", r3: "− + ↑" },
  gamecube: { l3: "−", holdL3: "hold −", lb: "ZL", view: "−" },
};
/** Stand-ins every pad has, so they never feel pad-specific: View + ↑ is R3 (Activities; held, its page). */
export const UNIVERSAL_STAND_INS: Readonly<Partial<Record<Action, string>>> = { r3: "view+up" };
/** Pad kinds with no stick to click: View is their L3 there (tap Orbit, hold 0.6 s Home). */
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
  | "settings" | "fpsOverlay" | "quickSettings" | "controlCenter" | "activities" | "orbit" | "home" | "playPause";

export interface ShortcutAction {
  id: ShortcutId;
  label: string;
  /** Core's default combination, written as comboKey() writes it. */
  defaultCombo?: string;
  /** Whether it works over a game unless he changes it. */
  inGames: boolean;
}

/** The fixed list of what a shortcut can do (Core's actions, not free text). The first nine have defaults (§3b). */
export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  { id: "pip", label: "Picture in picture", defaultCombo: "view+menu", inGames: true },
  { id: "jarvis", label: "Talk to Jarvis", defaultCombo: "view+y", inGames: false },
  { id: "lastGame", label: "Switch to your last game", defaultCombo: "view+x", inGames: false },
  { id: "screenshot", label: "Screenshot", defaultCombo: "view+a", inGames: false },
  { id: "record", label: "Record a clip", defaultCombo: "view+a@hold", inGames: false },
  { id: "mute", label: "Mute all sound", defaultCombo: "view+b", inGames: false },
  { id: "previousTrack", label: "Previous track", defaultCombo: "view+lt", inGames: false },
  { id: "nextTrack", label: "Next track", defaultCombo: "view+rt", inGames: false },
  { id: "sleep", label: "Sleep", defaultCombo: "view+down@confirm", inGames: false },
  { id: "settings", label: "Settings", inGames: false },
  { id: "fpsOverlay", label: "FPS overlay on or off", inGames: false },
  { id: "quickSettings", label: "Quick settings", inGames: false },
  { id: "controlCenter", label: "Control Center", inGames: false },
  { id: "activities", label: "Activities", inGames: false },
  { id: "orbit", label: "Orbit", inGames: false },
  { id: "home", label: "Home", inGames: false },
  { id: "playPause", label: "Play or pause music", inGames: false },
];

const CHORD_ORDER: readonly ChordButton[] = ["view", "menu", "a", "b", "x", "y", "lb", "rb", "lt", "rt", "l3", "r3", "up", "down", "left",
  "right", "l4", "l5", "r4", "r5", "p1", "p2", "home", "search"];

/** A chord written as text: buttons joined with "+" (View first), then "@hold" or "@confirm" for a held one. */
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

/** Why a combination can't be a shortcut, or undefined when it can. Single buttons are taken by the rules (a spare button
 *  only some pads have is fine alone); Home is read first by Windows and Steam; stand-in chords belong to small pads. */
export function comboProblem(text: string): "single" | "home" | "standIn" | "noView" | "invalid" | undefined {
  const chord = parseCombo(text);
  if (!chord) return "invalid";
  if (chord.buttons.includes("home") || chord.buttons.includes("search")) return "home";
  const spares = chord.buttons.filter((button) => SPARE_BUTTONS.includes(button));
  if (chord.buttons.length === 1) return spares.length ? undefined : "single";
  if (!chord.buttons.includes("view") && spares.length === 0) return "noView";
  const base = comboKey({ buttons: chord.buttons, gesture: "tap" });
  if ((STAND_IN_CHORDS as readonly string[]).includes(base)) return "standIn";
  return undefined;
}

/** Plain words for comboProblem's answers, for the Shortcuts page. */
export const COMBO_PROBLEM_WORDS: Readonly<Record<NonNullable<ReturnType<typeof comboProblem>>, string>> = {
  single: "One button alone already means something. Hold View and press another.",
  home: "Windows and Steam read the Home button first.",
  standIn: "That one stands in for a button smaller pads lack.",
  noView: "A shortcut starts with View.",
  invalid: "Those buttons can't be read.",
};

/** The buttons of a combination, written for people (View + Y, hold View + ↓). */
export function comboWords(text: string, names: Partial<Record<ChordButton, string>> = {}): string {
  const chord = parseCombo(text);
  if (!chord) return text;
  const name = (button: ChordButton) => names[button] ?? BUTTON_WORDS[button] ?? button.toUpperCase();
  const joined = chord.buttons.map(name).join(" + ");
  return chord.gesture === "tap" ? joined : `${joined}, ${chord.gesture === "confirm" ? "hold 1 s" : "hold"}`;
}

export const BUTTON_WORDS: Readonly<Partial<Record<ChordButton, string>>> = {
  view: "View", menu: "Start", a: "A", b: "B", x: "X", y: "Y", lb: "L1", rb: "R1", lt: "L2", rt: "R2", l3: "L3", r3: "R3",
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
export type HintButton = "a" | "b" | "x" | "y" | "lb" | "rb" | "lt" | "rt" | "menu" | "home" | "view" | "dpad" | "dpadx" | "stick" | "r3" | "l3";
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
