// 8BitDo Pro 3: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { HANDLES, TOP, TRIGGERS, FACE, DPAD_PART, STICK, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
  kind: "pro3", label: "8BitDo Pro 3", back: true, analog: true, rumble: true, sticks: ["ls", "rs"],
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "L"], ["rb", "R"], ["lt", "ZL"], ["rt", "ZR"],
    ["l3", "L3"], ["r3", "R3"], ["l4", "P1"], ["r4", "P2"], ["view", "−"], ["menu", "+"], ["capture", "Star"], ["home", "Home"]],
  body: { front: HANDLES, back: HANDLES },
  parts: [...TRIGGERS("ZL", "ZR"), ...TOP("L", "R"), ...FACE("A", "B", "X", "Y"), DPAD_PART(170, 160), STICK("ls", 245, 225), STICK("rs", 395, 225),
    { id: "view", shape: "circle", x: 270, y: 140, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 370, y: 140, w: 9, view: "front" },
    { id: "capture", shape: "circle", x: 290, y: 180, w: 8, view: "front" }, { id: "home", shape: "circle", x: 350, y: 180, w: 8, label: "", view: "front" },
    { id: "l4", shape: "pill", x: 230, y: 270, w: 40, h: 14, label: "P1", view: "back" }, { id: "r4", shape: "pill", x: 410, y: 270, w: 40, h: 14, label: "P2", view: "back" }],
};
