// Core 4.0.0 (play slice, board M40Map, left side): "What each button does, when you ask for it". Pure, with only erasable
// types (controllerMap.test.mjs). The feeder (dockFeeder.ts) gathers the game's names for its buttons (Steam's layouts on this
// PC, button_names.rs) and his own picture of the controller in his hands (pad_pictures.rs; it stays on his PC), and builds
// the lines here; the monitor's page (screens/dock/pages/Controller.tsx) draws them still, beside a game too.
//
// A button the game doesn't name is left out, never guessed.

export type MapSide = "left" | "right";
export type MapLine = { control: string; label: string; name: string; side: MapSide; spot: [number, number] | null };
export type MapPicture = { src: string; w: number; h: number };
/** What the monitor's Controller page gets on its channel ("core-dock-controller"). */
export type ControllerData = { gameName: string; picture: MapPicture | null; lines: MapLine[] };

/** Each side's controls, in the drawing's order (top to bottom); a side shows MAX_PER_SIDE at most. */
const LEFT = ["lt", "lb", "dpad", "up", "down", "left", "right", "ls", "l3", "view", "l4", "l5"] as const;
const RIGHT = ["rt", "rb", "y", "x", "b", "a", "rs", "r3", "menu", "r4", "r5"] as const;
export const MAX_PER_SIDE = 5;

const XBOX: Record<string, string> = { a: "A", b: "B", x: "X", y: "Y", lb: "LB", rb: "RB", lt: "LT", rt: "RT", l3: "LS", r3: "RS", menu: "Menu", view: "View" };
const LABELS: Record<string, Record<string, string>> = {
  dualsense: { a: "\u2715", b: "\u25CB", x: "\u25A1", y: "\u25B3", lb: "L1", rb: "R1", lt: "L2", rt: "R2", l3: "L3", r3: "R3", menu: "Options", view: "Create" },
  // His Pro 3 is in the Nintendo layout: the button every game reads as A (south) is printed B (photoModel.ts).
  pro3: { a: "B", b: "A", x: "Y", y: "X", lb: "L", rb: "R", lt: "ZL", rt: "ZR", l3: "L3", r3: "R3", menu: "+", view: "\u2212" },
  gamecube: { a: "A", b: "B", x: "X", y: "Y", lb: "Z", rb: "Z", lt: "L", rt: "R", menu: "Start" },
  steam2026: { a: "A", b: "B", x: "X", y: "Y", lb: "L1", rb: "R1", lt: "L2", rt: "R2", l3: "L3", r3: "R3", menu: "Menu", view: "View" },
};
const SHARED: Record<string, string> = { dpad: "D-pad", up: "D-pad up", down: "D-pad down", left: "D-pad left", right: "D-pad right",
  ls: "Left stick", rs: "Right stick", l4: "L4", r4: "R4", l5: "L5", r5: "R5" };

/** The printed name of a control on this kind of controller. */
export function buttonLabel(kind: string, control: string): string {
  return SHARED[control] ?? LABELS[kind]?.[control] ?? XBOX[control] ?? control.toUpperCase();
}

/** The lines, each with the game's name, its side, and where it sits on his picture (`spotOf`, in the picture's pixels; null
 *  draws no line to it). The D-pad is one line when all four arms do the same thing. */
export function mapLines(kind: string, names: Readonly<Record<string, string>>, spotOf: (control: string) => [number, number] | null): MapLine[] {
  const named: Record<string, string> = {};
  for (const [control, name] of Object.entries(names)) { const clean = (name ?? "").trim(); if (clean) named[control] = clean; }
  const arms = ["up", "down", "left", "right"].map((arm) => named[arm]);
  if (arms.every(Boolean) && arms.every((name) => name === arms[0])) {
    named.dpad = arms[0];
    for (const arm of ["up", "down", "left", "right"]) delete named[arm];
  }
  const side = (list: readonly string[], where: MapSide) => list.filter((control) => named[control])
    .slice(0, MAX_PER_SIDE)
    .map((control): MapLine => ({ control, label: buttonLabel(kind, control), name: named[control], side: where,
      spot: spotOf(control === "dpad" ? "up" : control) }));
  return [...side(LEFT, "left"), ...side(RIGHT, "right")];
}

/** The page's places, in its own 1920-wide units (the page multiplies them by --dock-scale): the picture's box, each line's
 *  text row, and where its connector starts and ends. */
export type MapPlace = MapLine & { y: number; from: [number, number] | null; to: [number, number] | null };
export const MAP_BOX = { x: 520, y: 100, w: 880, maxH: 640, rowTop: 98, rowGap: 130, labelSize: 42, nameSize: 54 } as const;

/** Rough width of a line's text in the page's units (for where its connector starts). */
function textWidth(text: string, size: number) { return Math.round([...text].length * size * 0.56); }

export function mapPlaces(lines: readonly MapLine[], picture: MapPicture | null): { box: { x: number; y: number; w: number; h: number } | null; places: MapPlace[] } {
  const h = picture && picture.w > 0 ? Math.min(MAP_BOX.maxH, Math.round(MAP_BOX.w * picture.h / picture.w)) : 0;
  const w = picture && picture.h > 0 && h === MAP_BOX.maxH ? Math.round(MAP_BOX.maxH * picture.w / picture.h) : MAP_BOX.w;
  const box = picture ? { x: Math.round(960 - w / 2), y: MAP_BOX.y, w, h } : null;
  const counts: Record<MapSide, number> = { left: 0, right: 0 };
  const places = lines.map((line): MapPlace => {
    const y = MAP_BOX.rowTop + counts[line.side]++ * MAP_BOX.rowGap;
    const mid = y + Math.round(MAP_BOX.nameSize * 0.7);
    const width = textWidth(line.label, MAP_BOX.labelSize) + 24 + textWidth(line.name, MAP_BOX.nameSize);
    const from: [number, number] = line.side === "left" ? [96 + width + 24, mid] : [1824 - width - 24, mid];
    const to: [number, number] | null = box && picture && line.spot
      ? [Math.round(box.x + line.spot[0] / picture.w * box.w), Math.round(box.y + line.spot[1] / picture.h * box.h)] : null;
    return { ...line, y, from: to ? from : null, to };
  });
  return { box, places };
}
