// 8BitDo Pro 3: traced from his photo since Core 2.3.0 (`art`, board T22CoreControl). `body` and `parts` stay as the old
// 640 × 360 drawing: `parts` still says which controls sit on the back, and pads without a trace use them.
import { HANDLES, TOP, TRIGGERS, FACE, DPAD_PART, STICK, dpad, DPAD_ON } from "./shared";
import type { Pad } from "./types";
// 2.3.0: his Pro 3 is in the Nintendo layout (A on the right, B at the bottom), so the button at the bottom, which every
// game reads as A (south), is named B, and so on round the diamond.
import { pad8bitdoPro3 } from "./art/8bitdo-pro-3";

export const pad: Pad = {
  kind: "pro3", label: "8BitDo Pro 3", back: true, analog: true, rumble: true, sticks: ["ls", "rs"],
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "B"], ["b", "A"], ["x", "Y"], ["y", "X"], ["lb", "L"], ["rb", "R"], ["lt", "ZL"], ["rt", "ZR"],
    ["l3", "L3"], ["r3", "R3"], ["l4", "P1"], ["r4", "P2"], ["view", "−"], ["menu", "+"], ["capture", "Star"], ["home", "Home"]],
  body: { front: HANDLES, back: HANDLES },
  parts: [...TRIGGERS("ZL", "ZR"), ...TOP("L", "R"), ...FACE("A", "B", "X", "Y"), DPAD_PART(170, 160), STICK("ls", 245, 225), STICK("rs", 395, 225),
    { id: "view", shape: "circle", x: 270, y: 140, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 370, y: 140, w: 9, view: "front" },
    { id: "capture", shape: "circle", x: 290, y: 180, w: 8, view: "front" }, { id: "home", shape: "circle", x: 350, y: 180, w: 8, label: "", view: "front" },
    { id: "l4", shape: "pill", x: 230, y: 270, w: 40, h: 14, label: "P1", view: "back" }, { id: "r4", shape: "pill", x: 410, y: 270, w: 40, h: 14, label: "P2", view: "back" }],
  art: { front: pad8bitdoPro3, map: { ...DPAD_ON("dpad"), lt: "trigger-lt", rt: "trigger-rt", lb: "bumper-lb", rb: "bumper-rb", ls: "stick-l", rs: "stick-r", l3: "stick-l", r3: "stick-r", view: "btn-select", menu: "btn-start", capture: "btn-star", home: "btn-home", a: "btn-b", b: "btn-a", x: "btn-y", y: "btn-x" } },
};
