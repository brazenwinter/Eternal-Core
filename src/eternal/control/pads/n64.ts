// 8BitDo N64: traced from his photo since Core 2.3.0 (`art`, board T22CoreControl). `body` and `parts` stay as the old
// 640 × 360 drawing: `parts` still says which controls sit on the back, and pads without a trace use them.
import { TOP, DPAD_PART, STICK, dpad, DPAD_ON } from "./shared";
import type { Pad } from "./types";
import { pad8bitdo64 } from "./art/8bitdo-64";

export const pad: Pad = {
  // Core 3.0.0: its own names (a Z behind each shoulder, the stick press, star, − and the 8BitDo mark), the C buttons read as
  // the right stick, and no promise of rumble on a PC (8BitDo lists it only for the Switch and the Analogue 3D).
  kind: "n64", label: "8BitDo N64", back: true, analog: false, rumble: false, sticks: ["ls", "rs"],
  names: [["ls", "Stick"], ["rs", "C buttons"], ...dpad, ["a", "A"], ["b", "B"], ["lt", "Left Z"], ["rt", "Right Z"], ["lb", "L"], ["rb", "R"], ["l3", "Stick press"],
    ["menu", "Start"], ["view", "−"], ["capture", "Star"], ["home", "8BitDo"]],
  body: { front: "M90 90 Q320 60 550 90 Q610 110 600 190 Q590 240 540 240 L420 240 Q380 330 320 330 Q260 330 220 240 L100 240 Q50 240 40 190 Q30 110 90 90Z",
    back: "M90 90 Q320 60 550 90 Q610 110 600 190 Q590 240 540 240 L420 240 Q380 330 320 330 Q260 330 220 240 L100 240 Q50 240 40 190 Q30 110 90 90Z" },
  parts: [...TOP("L", "R"), DPAD_PART(130, 160), STICK("ls", 320, 250),
    { id: "a", shape: "circle", x: 470, y: 195, w: 18, label: "A", view: "front", tint: "#1e4c8a" }, { id: "b", shape: "circle", x: 440, y: 170, w: 18, label: "B", view: "front", tint: "#1f6b48" },
    { id: "rs", shape: "dpad", x: 525, y: 150, w: 54, label: "C", view: "front", tint: "#8a6d1f" },
    { id: "menu", shape: "circle", x: 320, y: 150, w: 12, label: "", view: "front", tint: "#8a1f2e" }, { id: "home", shape: "circle", x: 320, y: 118, w: 8, label: "", view: "front" },
    { id: "lt", shape: "trigger", x: 320, y: 300, w: 60, h: 22, label: "Z", view: "back" }],
  art: { front: pad8bitdo64, map: { ...DPAD_ON("dpad"), lt: "trigger-z", lb: "bumper-l", rb: "bumper-r", ls: "stick-l", rs: ["btn-c-up", "btn-c-left", "btn-c-right", "btn-c-down"], x: "btn-c-down", y: "btn-c-up", view: "btn-minus", home: "btn-home", menu: "btn-start", a: "btn-a", b: "btn-b" } },
};
