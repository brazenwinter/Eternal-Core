// Controller: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { HANDLES, TOP, TRIGGERS, FACE, DPAD_PART, STICK, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
  kind: "generic", label: "Controller", back: false, analog: true, rumble: true, sticks: ["ls", "rs"],
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"],
    ["l3", "L3"], ["r3", "R3"], ["view", "View"], ["menu", "Menu"], ["home", "Home"]],
  body: { front: HANDLES },
  parts: [...TRIGGERS("LT", "RT"), ...TOP("LB", "RB"), ...FACE("A", "B", "X", "Y"), DPAD_PART(170, 160), STICK("ls", 245, 225), STICK("rs", 395, 225),
    { id: "view", shape: "circle", x: 270, y: 140, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 370, y: 140, w: 9, view: "front" },
    { id: "home", shape: "circle", x: 320, y: 120, w: 12, label: "", view: "front" }],
};
