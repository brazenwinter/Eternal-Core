// Wii Remote: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { DPAD_PART, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
  kind: "wiimote", label: "Wii Remote", back: true, analog: false, rumble: true, sticks: [], noTuning: true,
  names: [...dpad, ["a", "A"], ["b", "B"], ["view", "−"], ["menu", "+"], ["home", "Home"], ["x", "1"], ["y", "2"]],
  body: { front: "M70 140 Q70 120 90 120 L570 120 Q590 120 590 140 L590 220 Q590 240 570 240 L90 240 Q70 240 70 220Z",
    back: "M70 140 Q70 120 90 120 L570 120 Q590 120 590 140 L590 220 Q590 240 570 240 L90 240 Q70 240 70 220Z" },
  parts: [DPAD_PART(140, 180), { id: "a", shape: "circle", x: 240, y: 180, w: 22, label: "A", view: "front" },
    { id: "view", shape: "circle", x: 320, y: 160, w: 9, label: "−", view: "front" }, { id: "home", shape: "circle", x: 320, y: 180, w: 9, label: "", view: "front" },
    { id: "menu", shape: "circle", x: 320, y: 200, w: 9, label: "+", view: "front" },
    { id: "x", shape: "circle", x: 470, y: 180, w: 14, label: "1", view: "front" }, { id: "y", shape: "circle", x: 520, y: 180, w: 14, label: "2", view: "front" },
    { id: "b", shape: "trigger", x: 200, y: 180, w: 70, h: 36, label: "B", view: "back" }],
};
