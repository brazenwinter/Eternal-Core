// Leverless arcade: traced from his photo since Core 2.3.0 (`art`, board T22CoreControl). `body` and `parts` stay as the old
// 640 × 360 drawing: `parts` still says which controls sit on the back, and pads without a trace use them.
import { dpad } from "./shared";
import type { Pad } from "./types";
import { pad8bitdoArcade } from "./art/8bitdo-arcade";

export const pad: Pad = {
  // Core 3.0.0: his is the 8BitDo Arcade, Xbox model: the names printed on it (LSB, RSB, Share, the Xbox button). P1 and P2
  // copy another button inside the controller, so they aren't buttons of their own here (the page says so).
  kind: "arcade", label: "8BitDo Arcade", back: false, analog: false, socd: true, rumble: false, sticks: [],
  names: [...dpad, ["x", "X"], ["y", "Y"], ["rb", "RB"], ["lb", "LB"], ["a", "A"], ["b", "B"], ["rt", "RT"], ["lt", "LT"], ["l3", "LSB"], ["r3", "RSB"],
    ["view", "View"], ["menu", "Menu"], ["capture", "Share"], ["home", "Xbox"]],
  body: { front: "M40 60 L600 60 Q620 60 620 80 L620 290 Q620 310 600 310 L40 310 Q20 310 20 290 L20 80 Q20 60 40 60Z" },
  parts: [{ id: "left", shape: "circle", x: 110, y: 170, w: 22, label: "←", view: "front" }, { id: "down", shape: "circle", x: 160, y: 160, w: 22, label: "↓", view: "front" },
    { id: "right", shape: "circle", x: 205, y: 175, w: 22, label: "→", view: "front" }, { id: "up", shape: "circle", x: 230, y: 255, w: 26, label: "↑", view: "front" },
    ...[["x", 330, 150], ["y", 385, 135], ["rb", 440, 140], ["lb", 495, 150], ["a", 330, 210], ["b", 385, 195], ["rt", 440, 200], ["lt", 495, 210]]
      .map(([id, x, y]) => ({ id: id as string, shape: "circle" as const, x: x as number, y: y as number, w: 22, label: (id as string).toUpperCase(), view: "front" as const })),
    { id: "view", shape: "pill", x: 270, y: 85, w: 16, h: 8, view: "front" }, { id: "menu", shape: "pill", x: 370, y: 85, w: 16, h: 8, view: "front" },
    { id: "home", shape: "circle", x: 320, y: 85, w: 10, label: "", view: "front" }],
  art: { front: pad8bitdoArcade, map: { dpad: ["dir-up", "dir-down", "dir-left", "dir-right"], up: "dir-up", down: "dir-down", left: "dir-left", right: "dir-right", a: "btn-a", b: "btn-b", x: "btn-x", y: "btn-y", lb: "btn-lb", rb: "btn-rb", lt: "btn-lt", rt: "btn-rt", l3: "btn-lsb", r3: "btn-rsb", l4: "btn-p1", r4: "btn-p2", home: "btn-guide", view: "btn-view", menu: "btn-menu", capture: "btn-share" } },
};
