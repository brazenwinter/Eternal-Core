// 8BitDo Pro 3: traced from his photo since Core 2.3.0 (`art`, board T22CoreControl). `body` and `parts` stay as the old
// 640 × 360 drawing: `parts` still says which controls sit on the back, and pads without a trace use them.
import { HANDLES, TOP, TRIGGERS, FACE, DPAD_PART, STICK, dpad, DPAD_ON } from "./shared";
import type { Pad } from "./types";
// 2.3.0: his Pro 3 is in the Nintendo layout (A on the right, B at the bottom), so the button at the bottom, which every
// game reads as A (south), is named B, and so on round the diamond.
import { pad8bitdoPro3 } from "./art/8bitdo-pro-3";

export const pad: Pad = {
  kind: "pro3", label: "8BitDo Pro 3", back: true, analog: true, rumble: true, sticks: ["ls", "rs"],
  // Core 3.0.0: the names printed on his Pro 3 (L1 R1 L2 R2, L4 and R4 on top, PL and PR on the back), not L R ZL ZR and
  // P1 P2. Which of SDL's four paddle buttons each one is gets proven by Check a controller in D mode.
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "B"], ["b", "A"], ["x", "Y"], ["y", "X"], ["lb", "L1"], ["rb", "R1"], ["lt", "L2"], ["rt", "R2"],
    ["l3", "L3"], ["r3", "R3"], ["l4", "L4"], ["r4", "R4"], ["l5", "PL"], ["r5", "PR"], ["view", "− Select"], ["menu", "+ Start"], ["capture", "Star"], ["home", "Home"]],
  body: { front: HANDLES, back: HANDLES },
  parts: [...TRIGGERS("L2", "R2"), ...TOP("L1", "R1"), ...FACE("A", "B", "X", "Y"), DPAD_PART(170, 160), STICK("ls", 245, 225), STICK("rs", 395, 225),
    { id: "view", shape: "circle", x: 270, y: 140, w: 9, view: "front" }, { id: "menu", shape: "circle", x: 370, y: 140, w: 9, view: "front" },
    { id: "capture", shape: "circle", x: 290, y: 180, w: 8, view: "front" }, { id: "home", shape: "circle", x: 350, y: 180, w: 8, label: "", view: "front" },
    { id: "l4", shape: "pill", x: 200, y: 70, w: 30, h: 12, label: "L4", view: "back" }, { id: "r4", shape: "pill", x: 440, y: 70, w: 30, h: 12, label: "R4", view: "back" },
    { id: "l5", shape: "pill", x: 230, y: 270, w: 40, h: 14, label: "PL", view: "back" }, { id: "r5", shape: "pill", x: 410, y: 270, w: 40, h: 14, label: "PR", view: "back" }],
  art: { front: pad8bitdoPro3, map: { ...DPAD_ON("dpad"), lt: "trigger-lt", rt: "trigger-rt", lb: "bumper-lb", rb: "bumper-rb", ls: "stick-l", rs: "stick-r", l3: "stick-l", r3: "stick-r", view: "btn-select", menu: "btn-start", capture: "btn-star", home: "btn-home", a: "btn-b", b: "btn-a", x: "btn-y", y: "btn-x" } },
};
