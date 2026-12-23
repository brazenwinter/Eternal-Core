// Steam Controller (2026): traced from his photo since Core 2.3.0 (`art`, board T22CoreControl). `body` and `parts` stay as the old
// 640 × 360 drawing: `parts` still says which controls sit on the back, and pads without a trace use them.
import { STICK, dpad, DPAD_ON } from "./shared";
import type { Pad } from "./types";
import { steamController2026 } from "./art/steam-controller-2026";
import { steamController2026Back } from "./art/steam-controller-2026-back";

export const pad: Pad = {
  kind: "steam2026", label: "Steam Controller (2026)", back: true, analog: true, rumble: true, sticks: ["ls", "rs"],
  // Core 3.0.0: the names printed on his controller (L1, R1, L2, R2), not Xbox's. "⋯" is a button of its own (review B8).
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "L1"], ["rb", "R1"], ["lt", "L2"], ["rt", "R2"],
    ["l3", "L3"], ["r3", "R3"], ["l4", "L4"], ["l5", "L5"], ["r4", "R4"], ["r5", "R5"], ["view", "View"], ["menu", "Menu"], ["misc2", "⋯"], ["home", "Steam"]],
  body: { front: "M58 30 Q320 5 582 30 Q630 40 632 120 Q634 200 580 200 Q540 200 520 160 L120 160 Q100 200 60 200 Q6 200 8 120 Q10 40 58 30Z",
    back: "M58 30 Q320 5 582 30 Q630 40 632 120 Q634 200 580 200 Q540 200 520 160 L120 160 Q100 200 60 200 Q6 200 8 120 Q10 40 58 30Z" },
  parts: [{ id: "lt", shape: "trigger", x: 120, y: 18, w: 100, h: 18, label: "L2", view: "front" }, { id: "rt", shape: "trigger", x: 520, y: 18, w: 100, h: 18, label: "R2", view: "front" },
    { id: "lb", shape: "trigger", x: 120, y: 42, w: 110, h: 16, label: "L1", view: "front" }, { id: "rb", shape: "trigger", x: 520, y: 42, w: 110, h: 16, label: "R1", view: "front" },
    STICK("ls", 150, 85), STICK("rs", 490, 85), { id: "dpad", shape: "dpad", x: 70, y: 110, w: 44, view: "front" },
    { id: "trackpad-l", shape: "rect", x: 200, y: 130, w: 80, h: 60, label: "", view: "front" }, { id: "trackpad-r", shape: "rect", x: 440, y: 130, w: 80, h: 60, label: "", view: "front" },
    ...[["y", 570, 82], ["x", 552, 100], ["b", 588, 100], ["a", 570, 118]].map(([id, x, y]) => ({ id: id as string, shape: "circle" as const, x: x as number, y: y as number, w: 10, label: (id as string).toUpperCase(), view: "front" as const })),
    { id: "view", shape: "pill", x: 285, y: 70, w: 14, h: 8, view: "front" }, { id: "menu", shape: "pill", x: 355, y: 70, w: 14, h: 8, view: "front" },
    { id: "home", shape: "circle", x: 320, y: 48, w: 14, label: "", view: "front" }, { id: "misc2", shape: "circle", x: 320, y: 92, w: 8, label: "", view: "front" },
    { id: "l4", shape: "pill", x: 90, y: 175, w: 32, h: 12, label: "L4", view: "back" }, { id: "l5", shape: "pill", x: 140, y: 182, w: 32, h: 12, label: "L5", view: "back" },
    { id: "r4", shape: "pill", x: 550, y: 175, w: 32, h: 12, label: "R4", view: "back" }, { id: "r5", shape: "pill", x: 500, y: 182, w: 32, h: 12, label: "R5", view: "back" }],
  art: { front: steamController2026, back: steamController2026Back, map: { ...DPAD_ON("dpad"), lt: "trigger-lt", rt: "trigger-rt", lb: "bumper-lb", rb: "bumper-rb", ls: "stick-l", rs: "stick-r", l3: "stick-l", r3: "stick-r", "trackpad-l": "trackpad-l", "trackpad-r": "trackpad-r", home: "btn-steam", view: "btn-view", menu: "btn-menu", misc2: "btn-qam", a: "btn-a", b: "btn-b", x: "btn-x", y: "btn-y", l4: "btn-l4", l5: "btn-l5", r4: "btn-r4", r5: "btn-r5" } },
};
