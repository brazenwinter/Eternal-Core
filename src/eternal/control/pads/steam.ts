// Steam Controller: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { TOP, TRIGGERS, FACE, STICK, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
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
};
