// What each of Vonn's nine controllers has (Mark II spec › Controller pages): its controls with their names on that
// pad, whether it gets a Back view (only pads with controls on the back or underside: both Steam Controllers, the
// Pro 3, the N64 pad's Z, and the Wii Remote's B), its triggers and rumble, and where each part sits in its drawing
// (viewBox 640 × 360, front and back). Any other pad is drawn as a generic pad from what SDL reports.
import type { Kind } from "./api";

export type Part = {
  id: string;
  /** Shape: a round button, a pill, a stick (well + cap), the D-pad, a trigger along the top edge. */
  shape: "circle" | "pill" | "stick" | "dpad" | "trigger" | "rect";
  x: number; y: number; w?: number; h?: number;
  label?: string;
  view: "front" | "back";
  /** Fill of a coloured face button (GameCube A green, B red…). */
  tint?: string;
};

export type Pad = {
  kind: Kind;
  label: string;
  /** Control id → its name on this pad, in the order the strip lists them. */
  names: [string, string][];
  back: boolean;
  /** Analog triggers (pull rows); false for the N64 pad and the arcade stick. */
  analog: boolean;
  /** The GameCube pad's light-shield stops. */
  shield?: boolean;
  /** Leverless: what left and right together send. */
  socd?: boolean;
  rumble: boolean;
  sticks: ("ls" | "rs")[];
  /** Body outline(s), front and back. */
  body: { front: string; back?: string };
  parts: Part[];
  /** No tuning (the Wii Remote: Dolphin owns its pointer and motion). */
  noTuning?: boolean;
};

const DPAD = ["up", "Up"], DOWN = ["down", "Down"], LEFT = ["left", "Left"], RIGHT = ["right", "Right"];
const dpad = [DPAD, DOWN, LEFT, RIGHT] as [string, string][];

// A classic two-handled pad outline, shared by several drawings with small changes.
const HANDLES = "M120 90 Q320 40 520 90 Q610 120 600 230 Q590 320 520 320 Q470 320 440 260 L200 260 Q170 320 120 320 Q50 320 40 230 Q30 120 120 90Z";
const TOP = (left: string, right: string, view: "front" | "back" = "front"): Part[] => [
  { id: "lb", shape: "trigger", x: 150, y: 66, w: 120, h: 24, label: left, view },
  { id: "rb", shape: "trigger", x: 490, y: 66, w: 120, h: 24, label: right, view },
];
const TRIGGERS = (left: string, right: string): Part[] => [
  { id: "lt", shape: "trigger", x: 150, y: 36, w: 104, h: 22, label: left, view: "front" },
  { id: "rt", shape: "trigger", x: 490, y: 36, w: 104, h: 22, label: right, view: "front" },
];
const FACE = (a: string, b: string, x: string, y: string, tint = false): Part[] => [
  { id: "a", shape: "circle", x: 470, y: 196, w: 30, label: a, view: "front", tint: tint ? "#1f6b48" : undefined },
  { id: "b", shape: "circle", x: 506, y: 160, w: 30, label: b, view: "front", tint: tint ? "#8a1f2e" : undefined },
  { id: "x", shape: "circle", x: 434, y: 160, w: 30, label: x, view: "front", tint: tint ? "#1e4c8a" : undefined },
  { id: "y", shape: "circle", x: 470, y: 124, w: 30, label: y, view: "front", tint: tint ? "#8a6d1f" : undefined },
];
const DPAD_PART = (x: number, y: number): Part => ({ id: "dpad", shape: "dpad", x, y, w: 64, view: "front" });
const STICK = (id: "ls" | "rs", x: number, y: number, label?: string): Part => ({ id, shape: "stick", x, y, w: 30, label, view: "front" });

export const PADS: Record<Kind, Pad> = {
  dualsense: {
    kind: "dualsense", label: "DualSense", back: false, analog: true, rumble: true, sticks: ["ls", "rs"],
    names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "Cross"], ["b", "Circle"], ["x", "Square"], ["y", "Triangle"],
      ["lb", "L1"], ["rb", "R1"], ["lt", "L2"], ["rt", "R2"], ["l3", "L3"], ["r3", "R3"], ["view", "Create"], ["menu", "Options"], ["touchpad", "Touchpad"], ["home", "PS"]],
    body: { front: HANDLES },
    parts: [...TRIGGERS("L2", "R2"), ...TOP("L1", "R1"), ...FACE("✕", "○", "□", "△"), DPAD_PART(170, 160),
      STICK("ls", 245, 225), STICK("rs", 395, 225),
      { id: "touchpad", shape: "rect", x: 320, y: 125, w: 150, h: 64, label: "", view: "front" },
      { id: "view", shape: "pill", x: 225, y: 110, w: 18, h: 10, view: "front" }, { id: "menu", shape: "pill", x: 415, y: 110, w: 18, h: 10, view: "front" },
      { id: "home", shape: "circle", x: 320, y: 220, w: 12, label: "", view: "front" }],
  },
  xbox: {
    kind: "xbox", label: "Xbox Series", back: false, analog: true, rumble: true, sticks: ["ls", "rs"],
    names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"],
      ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"], ["l3", "Left stick press"], ["r3", "Right stick press"], ["view", "View"], ["menu", "Menu"], ["capture", "Share"], ["home", "Xbox"]],
    body: { front: "M130 95 Q320 60 510 95 Q600 120 600 225 Q595 315 525 315 Q480 312 450 255 L190 255 Q160 312 115 315 Q45 315 40 225 Q40 120 130 95Z" },
    parts: [...TRIGGERS("LT", "RT"), ...TOP("LB", "RB"), ...FACE("A", "B", "X", "Y", true), STICK("ls", 170, 150), DPAD_PART(250, 220), STICK("rs", 395, 222),
      { id: "view", shape: "circle", x: 280, y: 150, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 360, y: 150, w: 9, view: "front" },
      { id: "capture", shape: "pill", x: 320, y: 178, w: 16, h: 8, view: "front" }, { id: "home", shape: "circle", x: 320, y: 112, w: 16, label: "", view: "front" }],
  },
  steam: {
    kind: "steam", label: "Steam Controller", back: true, analog: true, rumble: true, sticks: ["ls"],
    names: [["ls", "Stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "Left bumper"], ["rb", "Right bumper"], ["lt", "Left trigger"], ["rt", "Right trigger"],
      ["l3", "Stick press"], ["l4", "Left grip"], ["r4", "Right grip"], ["view", "Back"], ["menu", "Start"], ["home", "Steam"]],
    body: { front: "M100 80 Q320 50 540 80 Q610 100 605 200 Q600 310 530 310 Q480 300 450 230 L190 230 Q160 300 110 310 Q40 310 35 200 Q30 100 100 80Z",
      back: "M100 80 Q320 50 540 80 Q610 100 605 200 Q600 310 530 310 Q480 300 450 230 L190 230 Q160 300 110 310 Q40 310 35 200 Q30 100 100 80Z" },
    parts: [...TRIGGERS("LT", "RT"), ...TOP("LB", "RB"),
      { id: "dpad", shape: "circle", x: 170, y: 140, w: 46, label: "", view: "front" }, { id: "trackpad-r", shape: "circle", x: 470, y: 140, w: 46, label: "", view: "front" },
      STICK("ls", 250, 205), ...FACE("A", "B", "X", "Y").map((part) => ({ ...part, x: part.x - 70, y: part.y + 20, w: 18 })),
      { id: "view", shape: "pill", x: 270, y: 130, w: 14, h: 8, view: "front" }, { id: "menu", shape: "pill", x: 370, y: 130, w: 14, h: 8, view: "front" },
      { id: "home", shape: "circle", x: 320, y: 125, w: 16, label: "", view: "front" },
      { id: "l4", shape: "pill", x: 140, y: 230, w: 40, h: 12, label: "L4", view: "back" }, { id: "r4", shape: "pill", x: 500, y: 230, w: 40, h: 12, label: "R4", view: "back" }],
  },
  steam2026: {
    kind: "steam2026", label: "Steam Controller (2026)", back: true, analog: true, rumble: true, sticks: ["ls", "rs"],
    names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"],
      ["l3", "L3"], ["r3", "R3"], ["l4", "L4"], ["l5", "L5"], ["r4", "R4"], ["r5", "R5"], ["view", "View"], ["menu", "Menu"], ["misc2", "⋯"], ["home", "Steam"]],
    body: { front: "M58 30 Q320 5 582 30 Q630 40 632 120 Q634 200 580 200 Q540 200 520 160 L120 160 Q100 200 60 200 Q6 200 8 120 Q10 40 58 30Z",
      back: "M58 30 Q320 5 582 30 Q630 40 632 120 Q634 200 580 200 Q540 200 520 160 L120 160 Q100 200 60 200 Q6 200 8 120 Q10 40 58 30Z" },
    parts: [{ id: "lt", shape: "trigger", x: 120, y: 18, w: 100, h: 18, label: "LT", view: "front" }, { id: "rt", shape: "trigger", x: 520, y: 18, w: 100, h: 18, label: "RT", view: "front" },
      { id: "lb", shape: "trigger", x: 120, y: 42, w: 110, h: 16, label: "LB", view: "front" }, { id: "rb", shape: "trigger", x: 520, y: 42, w: 110, h: 16, label: "RB", view: "front" },
      STICK("ls", 150, 85), STICK("rs", 490, 85), { id: "dpad", shape: "dpad", x: 70, y: 110, w: 44, view: "front" },
      { id: "trackpad-l", shape: "rect", x: 200, y: 130, w: 80, h: 60, label: "", view: "front" }, { id: "trackpad-r", shape: "rect", x: 440, y: 130, w: 80, h: 60, label: "", view: "front" },
      ...[["y", 570, 82], ["x", 552, 100], ["b", 588, 100], ["a", 570, 118]].map(([id, x, y]) => ({ id: id as string, shape: "circle" as const, x: x as number, y: y as number, w: 10, label: (id as string).toUpperCase(), view: "front" as const })),
      { id: "view", shape: "pill", x: 285, y: 70, w: 14, h: 8, view: "front" }, { id: "menu", shape: "pill", x: 355, y: 70, w: 14, h: 8, view: "front" },
      { id: "home", shape: "circle", x: 320, y: 48, w: 14, label: "", view: "front" }, { id: "misc2", shape: "circle", x: 320, y: 92, w: 8, label: "", view: "front" },
      { id: "l4", shape: "pill", x: 90, y: 175, w: 32, h: 12, label: "L4", view: "back" }, { id: "l5", shape: "pill", x: 140, y: 182, w: 32, h: 12, label: "L5", view: "back" },
      { id: "r4", shape: "pill", x: 550, y: 175, w: 32, h: 12, label: "R4", view: "back" }, { id: "r5", shape: "pill", x: 500, y: 182, w: 32, h: 12, label: "R5", view: "back" }],
  },
  pro3: {
    kind: "pro3", label: "8BitDo Pro 3", back: true, analog: true, rumble: true, sticks: ["ls", "rs"],
    names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "L"], ["rb", "R"], ["lt", "ZL"], ["rt", "ZR"],
      ["l3", "L3"], ["r3", "R3"], ["l4", "P1"], ["r4", "P2"], ["view", "−"], ["menu", "+"], ["capture", "Star"], ["home", "Home"]],
    body: { front: HANDLES, back: HANDLES },
    parts: [...TRIGGERS("ZL", "ZR"), ...TOP("L", "R"), ...FACE("A", "B", "X", "Y"), DPAD_PART(170, 160), STICK("ls", 245, 225), STICK("rs", 395, 225),
      { id: "view", shape: "circle", x: 270, y: 140, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 370, y: 140, w: 9, view: "front" },
      { id: "capture", shape: "circle", x: 290, y: 180, w: 8, view: "front" }, { id: "home", shape: "circle", x: 350, y: 180, w: 8, label: "", view: "front" },
      { id: "l4", shape: "pill", x: 230, y: 270, w: 40, h: 14, label: "P1", view: "back" }, { id: "r4", shape: "pill", x: 410, y: 270, w: 40, h: 14, label: "P2", view: "back" }],
  },
  arcade: {
    kind: "arcade", label: "Leverless arcade", back: false, analog: false, socd: true, rumble: false, sticks: [],
    names: [...dpad, ["x", "X"], ["y", "Y"], ["rb", "RB"], ["lb", "LB"], ["a", "A"], ["b", "B"], ["rt", "RT"], ["lt", "LT"], ["view", "View"], ["menu", "Menu"], ["home", "Home"], ["l3", "L3"], ["r3", "R3"]],
    body: { front: "M40 60 L600 60 Q620 60 620 80 L620 290 Q620 310 600 310 L40 310 Q20 310 20 290 L20 80 Q20 60 40 60Z" },
    parts: [{ id: "left", shape: "circle", x: 110, y: 170, w: 22, label: "←", view: "front" }, { id: "down", shape: "circle", x: 160, y: 160, w: 22, label: "↓", view: "front" },
      { id: "right", shape: "circle", x: 205, y: 175, w: 22, label: "→", view: "front" }, { id: "up", shape: "circle", x: 230, y: 255, w: 26, label: "↑", view: "front" },
      ...[["x", 330, 150], ["y", 385, 135], ["rb", 440, 140], ["lb", 495, 150], ["a", 330, 210], ["b", 385, 195], ["rt", 440, 200], ["lt", 495, 210]]
        .map(([id, x, y]) => ({ id: id as string, shape: "circle" as const, x: x as number, y: y as number, w: 22, label: (id as string).toUpperCase(), view: "front" as const })),
      { id: "view", shape: "pill", x: 270, y: 85, w: 16, h: 8, view: "front" }, { id: "menu", shape: "pill", x: 370, y: 85, w: 16, h: 8, view: "front" },
      { id: "home", shape: "circle", x: 320, y: 85, w: 10, label: "", view: "front" }],
  },
  n64: {
    kind: "n64", label: "8BitDo N64", back: true, analog: false, rumble: true, sticks: ["ls", "rs"],
    names: [["ls", "Stick"], ["rs", "C buttons"], ...dpad, ["a", "A"], ["b", "B"], ["lt", "Z"], ["lb", "L"], ["rb", "R"], ["menu", "Start"], ["home", "Home"]],
    body: { front: "M90 90 Q320 60 550 90 Q610 110 600 190 Q590 240 540 240 L420 240 Q380 330 320 330 Q260 330 220 240 L100 240 Q50 240 40 190 Q30 110 90 90Z",
      back: "M90 90 Q320 60 550 90 Q610 110 600 190 Q590 240 540 240 L420 240 Q380 330 320 330 Q260 330 220 240 L100 240 Q50 240 40 190 Q30 110 90 90Z" },
    parts: [...TOP("L", "R"), DPAD_PART(130, 160), STICK("ls", 320, 250),
      { id: "a", shape: "circle", x: 470, y: 195, w: 18, label: "A", view: "front", tint: "#1e4c8a" }, { id: "b", shape: "circle", x: 440, y: 170, w: 18, label: "B", view: "front", tint: "#1f6b48" },
      { id: "rs", shape: "dpad", x: 525, y: 150, w: 54, label: "C", view: "front", tint: "#8a6d1f" },
      { id: "menu", shape: "circle", x: 320, y: 150, w: 12, label: "", view: "front", tint: "#8a1f2e" }, { id: "home", shape: "circle", x: 320, y: 118, w: 8, label: "", view: "front" },
      { id: "lt", shape: "trigger", x: 320, y: 300, w: 60, h: 22, label: "Z", view: "back" }],
  },
  gamecube: {
    kind: "gamecube", label: "8BitDo GameCube", back: false, analog: true, shield: true, rumble: false, sticks: ["ls", "rs"],
    names: [["ls", "Control stick"], ["rs", "C-stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["rb", "Z"], ["lt", "L"], ["rt", "R"], ["menu", "Start"], ["home", "Home"]],
    body: { front: HANDLES },
    parts: [{ id: "lt", shape: "trigger", x: 153, y: 75, w: 130, h: 34, label: "L", view: "front" }, { id: "rt", shape: "trigger", x: 487, y: 75, w: 130, h: 34, label: "R", view: "front" },
      { id: "rb", shape: "pill", x: 493, y: 105, w: 90, h: 18, label: "Z", view: "front", tint: "#3a2a5e" },
      STICK("ls", 178, 158), { id: "dpad", shape: "dpad", x: 208, y: 249, w: 70, view: "front" }, { ...STICK("rs", 428, 250), tint: "#c9a23a" },
      { id: "a", shape: "circle", x: 470, y: 160, w: 30, label: "A", view: "front", tint: "#1f6b48" }, { id: "b", shape: "circle", x: 425, y: 190, w: 17, label: "B", view: "front", tint: "#8a1f2e" },
      { id: "x", shape: "pill", x: 515, y: 145, w: 16, h: 30, label: "X", view: "front" }, { id: "y", shape: "pill", x: 464, y: 114, w: 30, h: 14, label: "Y", view: "front" },
      { id: "menu", shape: "circle", x: 320, y: 160, w: 10, label: "", view: "front" }, { id: "home", shape: "circle", x: 320, y: 200, w: 7, label: "", view: "front" }],
  },
  wiimote: {
    kind: "wiimote", label: "Wii Remote", back: true, analog: false, rumble: true, sticks: [], noTuning: true,
    names: [...dpad, ["a", "A"], ["b", "B"], ["view", "−"], ["menu", "+"], ["home", "Home"], ["x", "1"], ["y", "2"]],
    body: { front: "M70 140 Q70 120 90 120 L570 120 Q590 120 590 140 L590 220 Q590 240 570 240 L90 240 Q70 240 70 220Z",
      back: "M70 140 Q70 120 90 120 L570 120 Q590 120 590 140 L590 220 Q590 240 570 240 L90 240 Q70 240 70 220Z" },
    parts: [DPAD_PART(140, 180), { id: "a", shape: "circle", x: 240, y: 180, w: 22, label: "A", view: "front" },
      { id: "view", shape: "circle", x: 320, y: 160, w: 9, label: "−", view: "front" }, { id: "home", shape: "circle", x: 320, y: 180, w: 9, label: "", view: "front" },
      { id: "menu", shape: "circle", x: 320, y: 200, w: 9, label: "+", view: "front" },
      { id: "x", shape: "circle", x: 470, y: 180, w: 14, label: "1", view: "front" }, { id: "y", shape: "circle", x: 520, y: 180, w: 14, label: "2", view: "front" },
      { id: "b", shape: "trigger", x: 200, y: 180, w: 70, h: 36, label: "B", view: "back" }],
  },
  generic: {
    kind: "generic", label: "Controller", back: false, analog: true, rumble: true, sticks: ["ls", "rs"],
    names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"],
      ["l3", "L3"], ["r3", "R3"], ["view", "View"], ["menu", "Menu"], ["home", "Home"]],
    body: { front: HANDLES },
    parts: [...TRIGGERS("LT", "RT"), ...TOP("LB", "RB"), ...FACE("A", "B", "X", "Y"), DPAD_PART(170, 160), STICK("ls", 245, 225), STICK("rs", 395, 225),
      { id: "view", shape: "circle", x: 270, y: 140, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 370, y: 140, w: 9, view: "front" },
      { id: "home", shape: "circle", x: 320, y: 120, w: 12, label: "", view: "front" }],
  },
};

/** Core's own buttons: never remapped, Home and capture never reach a game (tour review, 20 Dec). */
export const CORE_OWNED = ["home", "capture", "view", "menu"] as const;
export const isCoreOwned = (id: string) => (CORE_OWNED as readonly string[]).includes(id);

/** SDL3 gamepad button index of each control (the bits in a live pad's `buttons`). */
export const SDL_INDEX: Record<string, number> = {
  a: 0, b: 1, x: 2, y: 3, view: 4, home: 5, menu: 6, l3: 7, r3: 8, lb: 9, rb: 10, up: 11, down: 12, left: 13, right: 14,
  capture: 15, r4: 16, l4: 17, r5: 18, l5: 19, touchpad: 20, misc2: 21,
};

export const padFor = (kind: Kind | undefined) => PADS[kind ?? "generic"] ?? PADS.generic;
export const nameOf = (pad: Pad, id: string) => pad.names.find(([control]) => control === id)?.[1] ?? id.toUpperCase();

/** What a control reads now from a live pad (0..1), for the tester, action mode and the drawing. Sticks and
 *  triggers count past a threshold so drift can't light them (action mode: sticks 60%, triggers 50%). */
export function activeControls(buttons: number, axes: number[], stickAt = 0.25, triggerAt = 0.12): Set<string> {
  const on = new Set<string>();
  for (const [id, index] of Object.entries(SDL_INDEX)) if (Math.floor(buttons / 2 ** index) % 2 === 1) on.add(id);
  if (on.has("up") || on.has("down") || on.has("left") || on.has("right")) on.add("dpad");
  const stick = (x = 0, y = 0) => Math.hypot(x, y) / 32767;
  if (stick(axes[0], axes[1]) >= stickAt) on.add("ls");
  if (stick(axes[2], axes[3]) >= stickAt) on.add("rs");
  if ((axes[4] ?? 0) / 32767 >= triggerAt) on.add("lt");
  if ((axes[5] ?? 0) / 32767 >= triggerAt) on.add("rt");
  return on;
}
