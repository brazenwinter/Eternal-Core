// Core 3.1.0: each controller's own button names, and what it can't do (his shortcuts plan, "What each controller can do",
// signed off 22 Dec 2026; boards Tour30Shortcuts and ScPads). The shortcut list (shortcutRows.ts), the Home strip's last
// line and the voice panel's "Hold Select" name the buttons the pad in his hand has.
//
// Pure data and pure functions, no React and no value imports, so node tests load it as it is.
// The kinds are src/eternal/pads/kinds.json's (identify.ts). A kind not listed here reads as a generic pad.

/** A button a shortcut can be made of, plus the two sticks as one each (their directions are the stick shortcuts). */
export type PadPart = "home" | "view" | "menu" | "a" | "b" | "x" | "y" | "lb" | "rb" | "lt" | "rt" | "l3" | "r3"
  | "up" | "down" | "left" | "right" | "leftStick" | "rightStick";

export type PadButtons = {
  /** The pad's plain name for the list's heading. */
  label: string;
  /** The words for each button it has. A part it lacks is left out. */
  names: Partial<Record<PadPart, string>>;
  /** A part it has, but that can't be part of a Home shortcut, and why (the N64's C buttons are X and Y and its right stick). */
  blocked?: Partial<Record<PadPart, string>>;
  /** Why a part is missing, where the plain "no … on this pad" isn't the whole story. */
  why?: Partial<Record<PadPart, string>>;
  /** One line the list ends with for this pad, if any. */
  note?: string;
};

const STANDARD: PadButtons["names"] = {
  home: "Home", view: "Select", menu: "Start", a: "A", b: "B", x: "X", y: "Y", lb: "L1", rb: "R1", lt: "L2", rt: "R2", l3: "L3", r3: "R3",
  up: "↑", down: "↓", left: "←", right: "→", leftStick: "Left stick", rightStick: "Right stick",
};

const PADS: Readonly<Record<string, PadButtons>> = {
  xbox: { label: "Xbox Series", names: { ...STANDARD, home: "Xbox", view: "View", menu: "Menu", lb: "LB", rb: "RB", lt: "LT", rt: "RT", l3: "LS", r3: "RS" } },
  dualsense: { label: "DualSense", names: { ...STANDARD, home: "PS", view: "touchpad", menu: "Options", a: "✕", b: "○", x: "□", y: "△" } },
  steam: { label: "Steam Controller", names: { ...STANDARD, home: "Steam", view: "View", menu: "Menu" } },
  steam2026: { label: "Steam Controller", names: { ...STANDARD, home: "Steam", view: "View", menu: "Menu" } },
  pro3: { label: "8BitDo Pro 3", names: { ...STANDARD, view: "−", menu: "+" } },
  gamecube: {
    label: "8BitDo GameCube",
    names: { ...STANDARD, view: "−", lb: "ZL", lt: "L", rt: "R", rb: "Z", l3: undefined, r3: undefined, rightStick: "C stick" },
    why: { l3: "No stick to click", r3: "No stick to click" },
    note: "No stick to click: a tap of − is Orbit, and − with ↑ is Activities.",
  },
  n64: {
    label: "8BitDo N64",
    names: { home: "Home", view: "−", menu: "Start", a: "A", b: "B", x: "C ↓", y: "C ↑", lb: "L", rb: "R", lt: "Z", up: "↑", down: "↓", left: "←", right: "→",
      leftStick: "Stick", rightStick: "C buttons" },
    blocked: { x: "Its C buttons are X and Y, so the game gets them", y: "Its C buttons are X and Y, so the game gets them" },
    why: { rt: "No R2 on this pad", l3: "No stick to click", r3: "No stick to click" },
    note: "No stick to click: a tap of − is Orbit, and − with ↑ is Activities. The C buttons act as the right stick.",
  },
  arcade: {
    label: "8BitDo Arcade",
    names: { ...STANDARD, home: "Guide", view: "View", l3: undefined, r3: undefined, leftStick: undefined, rightStick: undefined },
    why: { leftStick: "No sticks on this pad", rightStick: "No sticks on this pad", l3: "No sticks on this pad", r3: "No sticks on this pad" },
    note: "Its lock switch turns Home, Select and Start off.",
  },
  wiimote: {
    label: "Wii Remote",
    names: { home: "Home", view: "−", menu: "+", a: "A", b: "B", x: "1", y: "2", up: "↑", down: "↓", left: "←", right: "→" },
    why: { lb: "No shoulder buttons", rb: "No shoulder buttons", lt: "No triggers", rt: "No triggers", leftStick: "No sticks", rightStick: "No sticks",
      l3: "No stick to click", r3: "No stick to click" },
    note: "No stick to click: a tap of − is Orbit, and − with ↑ is Activities. Inside Dolphin the remote is the game's.",
  },
  generic: { label: "Controller", names: STANDARD },
};

/** Pure: a pad kind's buttons (a kind Core doesn't know reads as a generic pad). */
export function padButtons(kind: string | null | undefined): PadButtons {
  return PADS[kind ?? ""] ?? PADS.generic;
}

/** Pure: the word a pad uses for a part, or undefined when it has none. */
export function partName(kind: string | null | undefined, part: PadPart): string | undefined {
  return padButtons(kind).names[part];
}

/** Pure: why a part can't take part in a Home shortcut on this pad, or undefined when it can. */
export function partProblem(kind: string | null | undefined, part: PadPart): string | undefined {
  const pad = padButtons(kind);
  if (pad.blocked?.[part]) return pad.blocked[part];
  if (pad.names[part]) return undefined;
  return pad.why?.[part] ?? "Not on this pad";
}

/** Pure: Select as the pad calls it, for "Hold Select" (the DualSense's is its touchpad press). */
export function selectName(kind: string | null | undefined): string {
  return partName(kind, "view") ?? "Select";
}

/** Pads with no stick to click (map.ts NO_STICK_CLICK): the list is Home + Start held there. */
export const NO_STICK_CLICK_KINDS = ["wiimote", "gamecube", "n64"] as const;
export function hasStickClick(kind: string | null | undefined): boolean {
  return !(NO_STICK_CLICK_KINDS as readonly string[]).includes(kind ?? "");
}

/** Pure: the press that opens the shortcut list on this pad, in its own words ("PS + L3", "Hold Home + Start"). */
export function listPress(kind: string | null | undefined): { combo: string; words: string; short: string } {
  const names = padButtons(kind).names;
  if (hasStickClick(kind)) {
    const l3 = names.l3 ?? "L3";
    return { combo: "home+l3", words: `${names.home ?? "Home"} + ${l3}`, short: l3 };
  }
  const start = names.menu ?? "Start";
  return { combo: "home+menu@hold", words: `Hold ${names.home ?? "Home"} + ${start}`, short: `Hold ${start}` };
}
