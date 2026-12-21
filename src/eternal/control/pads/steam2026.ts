// Steam Controller (2026): the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { STICK, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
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
};
