// 8BitDo N64: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { TOP, DPAD_PART, STICK, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
  kind: "n64", label: "8BitDo N64", back: true, analog: false, rumble: true, sticks: ["ls", "rs"],
  names: [["ls", "Stick"], ["rs", "C buttons"], ...dpad, ["a", "A"], ["b", "B"], ["lt", "Z"], ["lb", "L"], ["rb", "R"], ["menu", "Start"], ["home", "Home"]],
  body: { front: "M90 90 Q320 60 550 90 Q610 110 600 190 Q590 240 540 240 L420 240 Q380 330 320 330 Q260 330 220 240 L100 240 Q50 240 40 190 Q30 110 90 90Z",
    back: "M90 90 Q320 60 550 90 Q610 110 600 190 Q590 240 540 240 L420 240 Q380 330 320 330 Q260 330 220 240 L100 240 Q50 240 40 190 Q30 110 90 90Z" },
  parts: [...TOP("L", "R"), DPAD_PART(130, 160), STICK("ls", 320, 250),
    { id: "a", shape: "circle", x: 470, y: 195, w: 18, label: "A", view: "front", tint: "#1e4c8a" }, { id: "b", shape: "circle", x: 440, y: 170, w: 18, label: "B", view: "front", tint: "#1f6b48" },
    { id: "rs", shape: "dpad", x: 525, y: 150, w: 54, label: "C", view: "front", tint: "#8a6d1f" },
    { id: "menu", shape: "circle", x: 320, y: 150, w: 12, label: "", view: "front", tint: "#8a1f2e" }, { id: "home", shape: "circle", x: 320, y: 118, w: 8, label: "", view: "front" },
    { id: "lt", shape: "trigger", x: 320, y: 300, w: 60, h: 22, label: "Z", view: "back" }],
};
