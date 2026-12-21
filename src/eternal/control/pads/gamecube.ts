// 8BitDo GameCube: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { HANDLES, STICK, dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
  kind: "gamecube", label: "8BitDo GameCube", back: false, analog: true, shield: true, rumble: false, sticks: ["ls", "rs"],
  names: [["ls", "Control stick"], ["rs", "C-stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["rb", "Z"], ["lt", "L"], ["rt", "R"], ["menu", "Start"], ["home", "Home"]],
  body: { front: HANDLES },
  parts: [{ id: "lt", shape: "trigger", x: 153, y: 75, w: 130, h: 34, label: "L", view: "front" }, { id: "rt", shape: "trigger", x: 487, y: 75, w: 130, h: 34, label: "R", view: "front" },
    { id: "rb", shape: "pill", x: 493, y: 105, w: 90, h: 18, label: "Z", view: "front", tint: "#3a2a5e" },
    STICK("ls", 178, 158), { id: "dpad", shape: "dpad", x: 208, y: 249, w: 70, view: "front" }, { ...STICK("rs", 428, 250), tint: "#c9a23a" },
    { id: "a", shape: "circle", x: 470, y: 160, w: 30, label: "A", view: "front", tint: "#1f6b48" }, { id: "b", shape: "circle", x: 425, y: 190, w: 17, label: "B", view: "front", tint: "#8a1f2e" },
    { id: "x", shape: "pill", x: 515, y: 145, w: 16, h: 30, label: "X", view: "front" }, { id: "y", shape: "pill", x: 464, y: 114, w: 30, h: 14, label: "Y", view: "front" },
    { id: "menu", shape: "circle", x: 320, y: 160, w: 10, label: "", view: "front" }, { id: "home", shape: "circle", x: 320, y: 200, w: 7, label: "", view: "front" }],
};
