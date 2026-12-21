// Leverless arcade: the drawing from Core 2.0.0, in the 640 × 360 box. A traced outline (a top-down photo of the pad) replaces
// `body` and the parts' places here, without touching any other pad.
import { dpad } from "./shared";
import type { Pad } from "./types";

export const pad: Pad = {
  kind: "arcade", label: "Leverless arcade", back: false, analog: false, socd: true, rumble: false, sticks: [],
  names: [...dpad, ["x", "X"], ["y", "Y"], ["rb", "RB"], ["lb", "LB"], ["a", "A"], ["b", "B"], ["rt", "RT"], ["lt", "LT"], ["view", "View"], ["menu", "Menu"], ["home", "Home"], ["l3", "L3"], ["r3", "R3"]],
  body: { front: "M40 60 L600 60 Q620 60 620 80 L620 290 Q620 310 600 310 L40 310 Q20 310 20 290 L20 80 Q20 60 40 60Z" },
  parts: [{ id: "left", shape: "circle", x: 110, y: 170, w: 22, label: "←", view: "front" }, { id: "down", shape: "circle", x: 160, y: 160, w: 22, label: "↓", view: "front" },
    { id: "right", shape: "circle", x: 205, y: 175, w: 22, label: "→", view: "front" }, { id: "up", shape: "circle", x: 230, y: 255, w: 26, label: "↑", view: "front" },
    ...[["x", 330, 150], ["y", 385, 135], ["rb", 440, 140], ["lb", 495, 150], ["a", 330, 210], ["b", 385, 195], ["rt", 440, 200], ["lt", 495, 210]]
      .map(([id, x, y]) => ({ id: id as string, shape: "circle" as const, x: x as number, y: y as number, w: 22, label: (id as string).toUpperCase(), view: "front" as const })),
    { id: "view", shape: "pill", x: 270, y: 85, w: 16, h: 8, view: "front" }, { id: "menu", shape: "pill", x: 370, y: 85, w: 16, h: 8, view: "front" },
    { id: "home", shape: "circle", x: 320, y: 85, w: 10, label: "", view: "front" }],
};
