// Core 3.0.0 (Mark III plan, "Pictures of the ones you own", boards M3Set, M3Art and M3Backs): which of his pictures shows
// each controller, where each of Core's controls sits on them (the measured spots in the pack's info.json, plus a few read
// off the same pictures by eye where info.json has none, below), and which picture to turn to for a back or top button.
// Pure, with only erasable types, so node's test runner loads it as is (photoModel.test.mjs).
//
// The pictures themselves never come from here: they're in the one packed file he picks in Settings › Controllers
// (src-tauri/src/eternal/pad_pictures.rs). Without it, Core draws its plain drawings.

import { lightsFor, outlineFor, outlinesOf, placeOn, transformFor, type LightState } from "../pads/outlines.ts";

export type View = "front" | "back" | "top";
/** One picture as Rust hands it over: its file, its size, and the measured spots (name → [x, y] in its pixels). */
export type Picture = { name: string; path: string; w: number; h: number; parts: Record<string, [number, number]> };
/** A light on a picture, in % of its width and height; `round` is a circle, otherwise a rounded pill. */
export type Spot = { id: string; x: number; y: number; w: number; h: number; round: boolean };

/** His pictures for each kind of controller (the pack's names). The red Wii Remote and the Nunchuk aren't his, so only the
 *  LEGO remote has pictures (variant "lego"). */
export const SETS: Readonly<Record<string, Partial<Record<View, string>>>> = {
  dualsense: { front: "ds", back: "dsb" },
  steam2026: { front: "st", back: "stb" },
  pro3: { front: "p3", back: "p3b", top: "p3t" },
  xbox: { front: "xb", back: "xbb", top: "xbt" },
  gamecube: { front: "gc", top: "gct" },
  n64: { front: "n64", top: "n64t" },
  arcade: { front: "arc" },
  wiimote: { front: "legof", back: "legob" },
  // Core 3.1.0: his CRKD Gibson guitar, when the pack has it (front, back, and the lower edge as its "top" picture).
  guitar: { front: "gtr", back: "gtrb", top: "gtre" },
  // Core 3.1.0 (board M31Handhelds): his Thor (open, and its lid closed) and Portal (front and back), when the pack has them.
  // Only the Handhelds page and the save screens show them; everyone else sees the plain drawings (saves/handheldArt.tsx).
  thor: { front: "thor", top: "thorlid" },
  portal: { front: "portal", back: "portalback" },
};

/** The pictures a pad gets: its set, or none (a Wii Remote drawn as the red one keeps the drawing). */
export function setFor(kind: string | null | undefined, variant?: string | null): Partial<Record<View, string>> | null {
  if (!kind) return null;
  if (kind === "wiimote" && variant !== "lego") return null;
  return SETS[kind] ?? null;
}

/** Spots read off the pictures by eye, in their pixels, where info.json measured none (sticks on the Pro 3 and N64, the
 *  arcade's stick buttons, paddles and 8BitDo button). */
export const EXTRA_SPOTS: Readonly<Record<string, Readonly<Record<string, [number, number]>>>> = {
  p3: { "stick-l": [468, 415], "stick-r": [893, 415] },
  n64: { "stick-l": [244, 262] },
  arc: { "btn-lsb": [902, 272], "btn-rsb": [1090, 697], "btn-p1": [630, 265], "btn-p2": [706, 765], "btn-8bitdo": [572, 115] },
};

type Place = readonly [View, string];
const DPAD = (part: string): Record<string, Place[]> => ({ dpad: [["front", part]], up: [["front", part]], down: [["front", part]], left: [["front", part]], right: [["front", part]] });

/** Where each of Core's controls sits on a kind's pictures: [view, part], in the order to prefer. Left and right on a back
 *  picture are as you hold the pad, so they're swapped on the picture (the spots are measured where they show). */
export const PLACES: Readonly<Record<string, Readonly<Record<string, readonly Place[]>>>> = {
  dualsense: {
    ...DPAD("dpad"), a: [["front", "btn-cross"]], b: [["front", "btn-circle"]], x: [["front", "btn-square"]], y: [["front", "btn-triangle"]],
    view: [["front", "btn-create"]], menu: [["front", "btn-options"]], home: [["front", "btn-ps"]], capture: [["front", "btn-mute"]],
    touchpad: [["front", "touchpad"]], ls: [["front", "stick-l"]], rs: [["front", "stick-r"]], l3: [["front", "stick-l"]], r3: [["front", "stick-r"]],
    // The back button kit (eXtremeRate RISE4): its paddles copy Cross and Circle, so lighting Cross lights the left one too.
    pl: [["back", "pl"]], pr: [["back", "pr"]], k3: [["back", "k3"]], k4: [["back", "k4"]],
  },
  steam2026: {
    ...DPAD("dpad"), a: [["front", "btn-a"]], b: [["front", "btn-b"]], x: [["front", "btn-x"]], y: [["front", "btn-y"]],
    view: [["front", "btn-view"]], menu: [["front", "btn-menu"]], home: [["front", "btn-steam"]], misc2: [["front", "btn-qam"]],
    "trackpad-l": [["front", "trackpad-l"]], "trackpad-r": [["front", "trackpad-r"]],
    ls: [["front", "stick-l"]], rs: [["front", "stick-r"]], l3: [["front", "stick-l"]], r3: [["front", "stick-r"]],
    l4: [["back", "l4"]], l5: [["back", "l5"]], r4: [["back", "r4"]], r5: [["back", "r5"]],
  },
  pro3: {
    // His Pro 3 is in the Nintendo layout: the button every game reads as A (south) is printed B, and so on.
    ...DPAD("dpad"), a: [["front", "btn-b"]], b: [["front", "btn-a"]], x: [["front", "btn-y"]], y: [["front", "btn-x"]],
    view: [["front", "btn-select"]], menu: [["front", "btn-start"]], home: [["front", "btn-home"]], capture: [["front", "btn-star"]],
    ls: [["front", "stick-l"]], rs: [["front", "stick-r"]], l3: [["front", "stick-l"]], r3: [["front", "stick-r"]],
    lb: [["top", "l1"]], rb: [["top", "r1"]], lt: [["top", "l2"]], rt: [["top", "r2"]], l4: [["top", "l4"]], r4: [["top", "r4"]],
    l5: [["back", "pl"]], r5: [["back", "pr"]], mode: [["back", "mode"]],
  },
  xbox: {
    ...DPAD("dpad"), a: [["front", "btn-a"]], b: [["front", "btn-b"]], x: [["front", "btn-x"]], y: [["front", "btn-y"]],
    view: [["front", "btn-view"]], menu: [["front", "btn-menu"]], home: [["front", "btn-guide"]], capture: [["front", "btn-share"]],
    ls: [["front", "stick-l"]], rs: [["front", "stick-r"]], l3: [["front", "stick-l"]], r3: [["front", "stick-r"]],
    lb: [["front", "bumper-lb"], ["top", "bumper-lb"]], rb: [["front", "bumper-rb"], ["top", "bumper-rb"]],
    lt: [["front", "trigger-lt"], ["top", "trigger-lt"]], rt: [["front", "trigger-rt"], ["top", "trigger-rt"]],
    pair: [["top", "pair"]],
  },
  gamecube: {
    ...DPAD("dpad"), a: [["front", "btn-a"]], b: [["front", "btn-b"]], x: [["front", "btn-x"]], y: [["front", "btn-y"]],
    view: [["front", "btn-minus"]], menu: [["front", "btn-plus"]], home: [["front", "btn-home"]], capture: [["front", "btn-star"]],
    extra: [["front", "btn-circle"]], ls: [["front", "stick-l"]], rs: [["front", "stick-c"]],
    lb: [["top", "zl"]], rb: [["top", "z"]], lt: [["top", "l"]], rt: [["top", "r"]],
  },
  n64: {
    ...DPAD("dpad"), a: [["front", "btn-a"]], b: [["front", "btn-b"]], menu: [["front", "btn-start"]], view: [["front", "btn-minus"]],
    home: [["front", "btn-home"]], capture: [["front", "btn-aux"]], ls: [["front", "stick-l"]], l3: [["front", "stick-l"]],
    rs: [["front", "btn-c-up"], ["front", "btn-c-left"], ["front", "btn-c-right"], ["front", "btn-c-down"]],
    lb: [["top", "l"]], rb: [["top", "r"]], lt: [["top", "zl"]], rt: [["top", "zr"]],
  },
  arcade: {
    dpad: [["front", "dir-up"], ["front", "dir-down"], ["front", "dir-left"], ["front", "dir-right"]],
    up: [["front", "dir-up"]], down: [["front", "dir-down"]], left: [["front", "dir-left"]], right: [["front", "dir-right"]],
    a: [["front", "btn-a"]], b: [["front", "btn-b"]], x: [["front", "btn-x"]], y: [["front", "btn-y"]],
    lb: [["front", "btn-lb"]], rb: [["front", "btn-rb"]], lt: [["front", "btn-lt"]], rt: [["front", "btn-rt"]],
    l3: [["front", "btn-lsb"]], r3: [["front", "btn-rsb"]], home: [["front", "btn-guide"]], view: [["front", "btn-view"]],
    menu: [["front", "btn-menu"]], capture: [["front", "btn-share"]], p1: [["front", "btn-p1"]], p2: [["front", "btn-p2"]],
  },
  wiimote: {
    ...DPAD("dpad"), a: [["front", "btn-a"]], b: [["back", "b"]], view: [["front", "btn-minus"]], menu: [["front", "btn-plus"]],
    home: [["front", "btn-home"]], x: [["front", "btn-1"]], y: [["front", "btn-2"]], power: [["front", "btn-power"]],
  },
  // Core 3.1.0 (board M31GuitarParts): a fret lights with the hub's button of the same name; the strum bar and the D-pad behind
  // the headstock are both the D-pad; View, Share, Menu and the slider are on the lower edge.
  guitar: {
    a: [["front", "fret-green"], ["front", "btn-a"]], b: [["front", "fret-red"], ["front", "btn-b"]],
    y: [["front", "fret-yellow"], ["front", "btn-y"]], x: [["front", "fret-blue"], ["front", "btn-x"]], lb: [["front", "fret-orange"], ["front", "btn-lb"]],
    frets: [["front", "fret-green"], ["front", "fret-red"], ["front", "fret-yellow"], ["front", "fret-blue"], ["front", "fret-orange"]],
    dpad: [["front", "strum"], ["back", "dpad"]], up: [["front", "strum"], ["back", "dpad"]], down: [["front", "strum"], ["back", "dpad"]],
    left: [["back", "dpad"]], right: [["back", "dpad"]], backdpad: [["back", "dpad"]],
    whammy: [["front", "whammy"]], ls: [["front", "stick-l"]], l3: [["front", "stick-l"]], rs: [["front", "stick-r"]],
    rb: [["front", "btn-rb"]], lt: [["front", "btn-lt"]], rt: [["front", "btn-rt"]], home: [["front", "btn-guide"]], ctrl: [["front", "ctrl"]],
    view: [["top", "btn-view"]], capture: [["top", "btn-share"]], menu: [["top", "btn-menu"]], slider: [["top", "slider"]],
  },
};

/** The places a control has on a kind's pictures. */
export function placesOf(kind: string, control: string): readonly Place[] { return PLACES[kind]?.[control] ?? []; }

/** The picture to show for the focused control: the front, unless that control only shows on the back or the top edge (the
 *  plan: "When you pick a back or top button, Core turns to the picture that shows it"). `available` is the views the pack
 *  has for this pad. */
export function viewFor(kind: string, focused: string | null | undefined, available: readonly View[]): View {
  const front: View = available.includes("front") ? "front" : available[0] ?? "front";
  if (!focused) return front;
  const places = placesOf(kind, focused).filter(([view]) => available.includes(view));
  if (!places.length || places.some(([view]) => view === front)) return front;
  return places[0][0];
}

/** A spot's position on its picture, measured (info.json) or read by eye (EXTRA_SPOTS). */
export function spotAt(picture: Picture, part: string): [number, number] | null {
  return picture.parts[part] ?? EXTRA_SPOTS[picture.name]?.[part] ?? null;
}

/** How big a light is, in % of the picture's width and height: by the kind of part, in units of the picture's longer side. */
export function spotSize(picture: Picture, part: string): { w: number; h: number; round: boolean } {
  const long = Math.max(picture.w, picture.h);
  const tall = picture.h > picture.w * 1.5; // the Wii Remote stands up
  let size: [number, number, boolean];
  if (/^(stick-|dpad)/.test(part)) size = [0.15, 0.15, true];
  else if (/^trackpad-/.test(part)) size = [0.22, 0.22, true];
  else if (part === "touchpad") size = [0.3, 0.17, false];
  else if (/^(trigger-|bumper-)/.test(part)) size = picture.name.endsWith("t") || picture.name.endsWith("b") ? [0.17, 0.1, false] : [0.13, 0.055, false];
  else if (/^(l[1-5]|r[1-5]|zl|zr|z|l|r)$/.test(part)) size = [0.16, 0.1, false];
  else if (/^(pl|pr)$/.test(part)) size = picture.name === "dsb" ? [0.13, 0.2, false] : [0.12, 0.17, false];
  else if (/^(k3|k4|set|mode|pair|usb)$/.test(part)) size = [0.06, 0.06, true];
  else if (part === "battery") size = [0.2, 0.14, false];
  else if (part === "b" && tall) size = [0.2, 0.1, false];
  else if (/^btn-(a|b|x|y|cross|circle|square|triangle|1|2|c-|lb|rb|lt|rt|lsb|rsb|p1|p2)/.test(part) || /^dir-/.test(part)) size = tall ? [0.085, 0.085, true] : [0.075, 0.075, true];
  // Core 3.1.0: the guitar is long, so its parts are small beside its length.
  else if (/^fret-/.test(part)) size = [0.028, 0.05, false];
  else if (part === "strum") size = [0.035, 0.11, false];
  else if (part === "whammy") size = [0.09, 0.05, false];
  else if (part === "slider") size = [0.05, 0.04, false];
  else size = tall ? [0.06, 0.06, true] : [0.05, 0.05, true];
  if (/^btn-(lsb|rsb|p1|p2)$/.test(part)) size = [0.11, 0.07, false];
  return { w: size[0] * long / picture.w * 100, h: size[1] * long / picture.h * 100, round: size[2] };
}

/** The lights for a set of controls on one picture. */
export function spotsFor(kind: string, picture: Picture, view: View, controls: Iterable<string>): Spot[] {
  const out: Spot[] = [];
  const seen = new Set<string>();
  for (const control of controls) {
    for (const [where, part] of placesOf(kind, control)) {
      if (where !== view || seen.has(`${control}:${part}`)) continue;
      const at = spotAt(picture, part);
      if (!at) continue;
      seen.add(`${control}:${part}`);
      const size = spotSize(picture, part);
      out.push({ id: control, x: at[0] / picture.w * 100, y: at[1] / picture.h * 100, ...size });
    }
  }
  return out;
}

/** Controls that sit on none of this pad's pictures (a DualSense's L1 and L2: no top edge picture), shown as chips. */
export function offPicture(kind: string, controls: readonly string[], available: readonly View[]): string[] {
  return controls.filter((control) => !placesOf(kind, control).some(([view]) => available.includes(view)));
}

/** Core 3.5.0 (tour note 30, board T34Highlight): one light on a picture, as the traced outline of the button (in the
 *  picture's pixels, through `transform`), or, where no traced drawing covers that part, a ring on the measured spot. */
export type PhotoLight =
  | { key: string; control: string; state: LightState; kind: "outline"; d: string; transform: string }
  | { key: string; control: string; state: LightState; kind: "spot"; spot: Spot };

/** The lights for one picture. `art` is the traced drawing made from this picture (same part names), when there is one. */
export function photoLights(kind: string, picture: Picture, view: View, art: { markup: string } | null | undefined, states: {
  focused?: string | null; changed?: Iterable<string>; pressed?: Iterable<string>; ok?: Iterable<string>; now?: string | null;
}): PhotoLight[] {
  const partsOf = (control: string) => placesOf(kind, control).filter(([where]) => where === view).map(([, part]) => part);
  const lights = lightsFor(partsOf, states);
  const outlines = art ? outlinesOf(art) : {};
  const spots: Record<string, [number, number]> = {};
  for (const part of Object.keys(outlines)) { const at = spotAt(picture, part); if (at) spots[part] = at; }
  const placement = art ? placeOn(outlines, spots, Math.max(picture.w, picture.h)) : null;
  const out: PhotoLight[] = [];
  for (const light of lights) {
    const key = `${light.part}:${light.arm ?? ""}:${light.state}`;
    const outline = placement ? outlineFor(outlines, light) : null;
    if (placement && outline) {
      out.push({ key, control: light.control, state: light.state, kind: "outline", d: outline.d,
        transform: transformFor(placement, outlines[light.part] ?? outline, spots[light.part]) });
      continue;
    }
    const at = spotAt(picture, light.part);
    if (!at) continue;
    out.push({ key, control: light.control, state: light.state, kind: "spot",
      spot: { id: light.control, x: at[0] / picture.w * 100, y: at[1] / picture.h * 100, ...spotSize(picture, light.part) } });
  }
  return out;
}
