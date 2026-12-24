// Core 3.1.0 (Mark III plan, "Your CRKD Gibson guitar"; boards M31Guitar and M31GuitarParts, signed off 23 Dec): the pure part
// of the guitar's page in Core Control. What each part does in Guitar Hero II, the strip of parts, the side panel's rows, the
// whammy and tilt as he set them (kept in Core's settings, `eternal.guitar`, read by Rust's eternal/guitar.rs), the menu chips,
// and which parts a live reading lights. Plain TypeScript with only erasable types, so node's test runner loads it as is
// (guitarModel.test.mjs).

/** How the whammy and tilt work in Guitar Hero II. Percent, as the page shows them; Rust turns them into PCSX2's fractions. */
export type GuitarTune = { whammy: "whammy" | "none"; deadzone: number; sensitivity: number; tilt: "star" | "none" };
/** "Changes apply to": Guitar Hero II only, or every guitar game. */
export type GuitarScope = "gh2" | "all";
export type GuitarSettings = { scope?: GuitarScope; gh2?: Partial<GuitarTune>; all?: Partial<GuitarTune> };

/** The board's values: whammy bends, a 5% dead spot, 100% sensitivity, tilt is Star Power. */
export const TUNE_DEFAULT: GuitarTune = { whammy: "whammy", deadzone: 5, sensitivity: 100, tilt: "star" };
export const DEADZONE_MAX = 50;
export const SENSITIVITY_MIN = 10;
export const SENSITIVITY_MAX = 200;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** A tune held to what PCSX2 accepts (the same limits Rust holds it to). */
export function clampTune(tune: Partial<GuitarTune> | null | undefined): GuitarTune {
  const out = { ...TUNE_DEFAULT, ...(tune ?? {}) };
  return {
    whammy: out.whammy === "none" ? "none" : "whammy",
    tilt: out.tilt === "none" ? "none" : "star",
    deadzone: clamp(Math.round(Number.isFinite(out.deadzone) ? out.deadzone : TUNE_DEFAULT.deadzone), 0, DEADZONE_MAX),
    sensitivity: clamp(Math.round(Number.isFinite(out.sensitivity) ? out.sensitivity : TUNE_DEFAULT.sensitivity), SENSITIVITY_MIN, SENSITIVITY_MAX),
  };
}

/** Which scope the page edits (Guitar Hero II only, as the board shows it, unless he picked every guitar game). */
export const scopeOf = (settings: GuitarSettings | null | undefined): GuitarScope => settings?.scope === "all" ? "all" : "gh2";

/** The tune a scope shows: Guitar Hero II's own, else every guitar game's, else the board's (as Rust's `tune_from`). */
export function tuneFor(settings: GuitarSettings | null | undefined, scope: GuitarScope): GuitarTune {
  if (scope === "gh2" && settings?.gh2 && typeof settings.gh2 === "object") return clampTune({ ...settings.all, ...settings.gh2 });
  return clampTune(settings?.all);
}

/** The settings after one change to a scope's tune (the other scope untouched). */
export function withTune(settings: GuitarSettings | null | undefined, scope: GuitarScope, change: Partial<GuitarTune>): GuitarSettings {
  const next = clampTune({ ...tuneFor(settings, scope), ...change });
  return { ...(settings ?? {}), [scope]: next };
}

/** Back to the board's values for a scope (Options › Back to how it came). Guitar Hero II then follows every guitar game. */
export function resetTune(settings: GuitarSettings | null | undefined, scope: GuitarScope): GuitarSettings {
  const next: GuitarSettings = { ...(settings ?? {}) };
  delete next[scope];
  return next;
}

// ——— The page ———

/** The strip under the drawing (board M31Guitar), in its order. `part` is the drawing's part it rings. */
export const STRIP: readonly { id: GuitarPart; label: string; part: string }[] = [
  { id: "frets", label: "Frets", part: "frets" },
  { id: "strum", label: "Strum bar", part: "dpad" },
  { id: "whammy", label: "Whammy bar", part: "whammy" },
  { id: "tilt", label: "Tilt", part: "tilt" },
  { id: "ls", label: "Left stick", part: "ls" },
  { id: "rs", label: "Right stick", part: "rs" },
  { id: "ctrl", label: "CTRL", part: "ctrl" },
  { id: "backdpad", label: "Back D-pad", part: "backdpad" },
];
export type GuitarPart = "frets" | "strum" | "whammy" | "tilt" | "ls" | "rs" | "ctrl" | "backdpad";

/** The tabs across the top (board M31Guitar). */
export const TABS = ["Buttons", "Whammy and tilt", "Setup", "Check"] as const;
export type GuitarTab = (typeof TABS)[number];

/** The callouts on the drawing: each part's name and what it does (the board's four boxes). */
export const CALLOUTS: readonly { id: GuitarPart; title: string; sub: string }[] = [
  { id: "strum", title: "Strum bar", sub: "Strum up and down" },
  { id: "tilt", title: "Tilt", sub: "Star Power" },
  { id: "whammy", title: "Whammy bar", sub: "Bends held notes" },
  { id: "frets", title: "Frets", sub: "Green, red, yellow, blue, orange" },
];

/** "In Core's menus" (board): each chip, with the colour of the fret that gives it. */
export const MENU_CHIPS: readonly { label: string; fret?: string }[] = [
  { label: "A, open", fret: "rgb(63 191 170)" },
  { label: "B, back", fret: "rgb(224 49 74)" },
  { label: "Y, search", fret: "rgb(245 200 40)" },
  { label: "X, options", fret: "rgb(60 110 240)" },
  { label: "LB, page left", fret: "rgb(245 130 40)" },
  { label: "Strum, up and down" },
];

/** What each part of the guitar gives Core's menus: the standard gamepad button it arrives as (Microsoft's guitar table: an
 *  Xbox guitar sends its frets as A, B, Y, X and LB and its strum bar as the D-pad) and the action Core's menus give that
 *  button (src/input.ts). Core keeps these fixed for the guitar: no profile changes them (uiRemap.ts). */
export const GUITAR_MENU: readonly (readonly [string, number, string])[] = [
  ["Green fret", 0, "a"], ["Red fret", 1, "b"], ["Blue fret", 2, "x"], ["Yellow fret", 3, "y"], ["Orange fret", 4, "lb"],
  ["Strum up", 12, "up"], ["Strum down", 13, "down"],
];

/** The slider and the dial, which Core can't read: where they should be. */
export const ON_THE_GUITAR: readonly { label: string; value: string }[] = [
  { label: "Slider on the lower edge", value: "PC" },
  { label: "Dial around the Xbox button", value: "1" },
];

export type Row = {
  id: string; label: string; value: string;
  /** choice: Left/Right through `options`; level: Left/Right steps; info: shown only; section: a heading. */
  kind: "choice" | "level" | "info" | "section";
  options?: readonly string[]; current?: string; meter?: number;
};

const percent = (value: number) => `${value}%`;

/** Where the whammy rests, in words, from Rust's reading (SDL's right stick X when it connected). */
export function restWords(rest: number | null | undefined): string {
  if (rest === null || rest === undefined) return "Found when it connects";
  if (rest <= -16384) return "Full left";
  if (rest >= 16384) return "Full right";
  return "In the middle";
}

/** The side panel's rows for a part. The whammy and tilt rows come with the guitar's own settings, as the board shows. */
export function panelRows(part: GuitarPart, tune: GuitarTune, rest: number | null | undefined, tab: GuitarTab = "Buttons"): Row[] {
  const whammy: Row[] = [
    { id: "whammy", label: "Does", value: tune.whammy === "whammy" ? "Whammy" : "Nothing", kind: "choice", options: ["whammy", "none"], current: tune.whammy },
    { id: "rest", label: "Rest point", value: restWords(rest), kind: "info" },
    { id: "deadzone", label: "Dead spot", value: percent(tune.deadzone), kind: "level", meter: tune.deadzone / 100 },
    { id: "sensitivity", label: "Sensitivity", value: percent(tune.sensitivity), kind: "level", meter: tune.sensitivity / SENSITIVITY_MAX },
  ];
  const tilt: Row[] = [
    { id: "tilt", label: "Does", value: tune.tilt === "star" ? "Star Power" : "Nothing", kind: "choice", options: ["star", "none"], current: tune.tilt },
    { id: "angle", label: "How far to tilt", value: "Set in CRKD's app", kind: "info" },
  ];
  const setup: Row[] = ON_THE_GUITAR.map((entry, n): Row => ({ id: `set-${n}`, label: entry.label, value: entry.value, kind: "info" }));
  const head = (id: string, label: string): Row => ({ id, label, value: "", kind: "section" });
  if (tab === "Setup") return [head("on-guitar", "Set these on the guitar"), ...setup];
  if (part === "whammy" || tab === "Whammy and tilt") return [...whammy, head("tilt-head", "Tilt"), ...tilt, head("on-guitar", "Set these on the guitar"), ...setup];
  if (part === "tilt") return [...tilt, head("whammy-head", "Whammy bar"), ...whammy, head("on-guitar", "Set these on the guitar"), ...setup];
  const info = (id: string, label: string, value: string): Row => ({ id, label, value, kind: "info" });
  switch (part) {
    case "frets": return [info("green", "Green", "A in Core's menus"), info("red", "Red", "B, back"), info("yellow", "Yellow", "Y, search"),
      info("blue", "Blue", "X, options"), info("orange", "Orange", "LB, page left"), info("gh2", "In Guitar Hero II", "Each fret plays its note")];
    case "strum": return [info("up", "Strum up", "Up in Core's menus"), info("down", "Strum down", "Down in Core's menus"), info("gh2", "In Guitar Hero II", "Strums either way")];
    case "ls": return [info("menus", "In Core's menus", "Moves around, like any stick"), info("gh2", "In Guitar Hero II", "Not used")];
    case "rs": return [info("menus", "In Core's menus", "Does nothing, so a resting whammy never scrolls"), info("gh2", "In Guitar Hero II", "Not used")];
    case "ctrl": return [info("ctrl", "Does", "Yours to set in CRKD's app")];
    case "backdpad": return [info("menus", "In Core's menus", "Moves around"), info("gh2", "In Guitar Hero II", "Up and down strum too")];
    default: return [];
  }
}

/** The title over the side panel. */
export function panelTitle(part: GuitarPart, tab: GuitarTab): string {
  if (tab === "Setup") return "Setup";
  if (tab === "Whammy and tilt") return "Whammy bar";
  return STRIP.find((entry) => entry.id === part)?.label ?? "";
}

/** A row's next value for Left/Right: a choice steps through its options; a level moves 1 (dead spot) or 5 (sensitivity). */
export function stepRow(row: Row, tune: GuitarTune, direction: -1 | 1): Partial<GuitarTune> | null {
  if (row.kind === "choice" && row.options) {
    const at = row.options.indexOf(row.current ?? "");
    const next = row.options[at + direction];
    if (next === undefined) return null;
    return row.id === "whammy" ? { whammy: next as GuitarTune["whammy"] } : row.id === "tilt" ? { tilt: next as GuitarTune["tilt"] } : null;
  }
  if (row.kind === "level") {
    if (row.id === "deadzone") { const value = clamp(tune.deadzone + direction, 0, DEADZONE_MAX); return value === tune.deadzone ? null : { deadzone: value }; }
    if (row.id === "sensitivity") { const value = clamp(tune.sensitivity + direction * 5, SENSITIVITY_MIN, SENSITIVITY_MAX); return value === tune.sensitivity ? null : { sensitivity: value }; }
  }
  return null;
}

/** Rows Left/Right or A can change. */
export const changeable = (rows: readonly Row[]) => rows.filter((row) => row.kind === "choice" || row.kind === "level");

const bit = (buttons: number, index: number) => Math.floor(buttons / 2 ** index) % 2 === 1;

/** The drawing's parts a live reading lights: the frets (SDL's A B X Y and LB bits), the strum bar (D-pad up or down), the
 *  whammy (right stick X a quarter away from where it rests) and tilt (right stick Y a third of the way up). */
export function litParts(buttons: number, axes: readonly number[], rest: number | null | undefined): Set<string> {
  const on = new Set<string>();
  for (const [id, index] of [["a", 0], ["b", 1], ["x", 2], ["y", 3], ["lb", 9]] as const) if (bit(buttons, index)) on.add(id);
  if (bit(buttons, 11) || bit(buttons, 12)) on.add("dpad");
  if (bit(buttons, 6)) on.add("menu");
  if (bit(buttons, 4)) on.add("view");
  const whammy = axes[2] ?? 0;
  const from = rest ?? -32768;
  if (Math.abs(whammy - from) / 65535 >= 0.25) on.add("whammy");
  if ((axes[3] ?? 0) <= -0.33 * 32767) on.add("tilt");
  if (Math.hypot(axes[0] ?? 0, axes[1] ?? 0) / 32767 >= 0.25) on.add("ls");
  return on;
}

// ——— Dial on 9 ———

/** What Core says when the guitar types keys: calm, and never the same line twice in a row. */
export const KEYBOARD_LINES = [
  "Your guitar is typing keys. Turn its dial back to 1.",
  "The guitar thinks it's a keyboard. Dial to 1 sorts that out.",
  "Dial on 9 makes the guitar type. Turn it back to 1 to play.",
] as const;

export function keyboardLine(previous: number): number { return (previous + 1) % KEYBOARD_LINES.length; }
