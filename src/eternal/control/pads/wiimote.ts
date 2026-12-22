// Wii Remote: traced from his photo since Core 2.3.0 (`art`, board T22CoreControl). `body` and `parts` stay as the old
// 640 × 360 drawing: `parts` still says which controls sit on the back, and pads without a trace use them.
import { DPAD_PART, dpad, DPAD_ON } from "./shared";
import type { Pad } from "./types";
import { wiiRemoteNunchuk } from "./art/wii-remote-nunchuk";
import { legoWiiRemote } from "./art/lego-wii-remote";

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
  art: { front: wiiRemoteNunchuk, map: { ...DPAD_ON("dpad"), a: "btn-a", b: "btn-b", view: "btn-minus", menu: "btn-plus", home: "btn-home", x: "btn-1", y: "btn-2", ls: "stick-l" }, variants: [{ id: "lego", label: "LEGO Wii Remote", front: legoWiiRemote }] },
};
