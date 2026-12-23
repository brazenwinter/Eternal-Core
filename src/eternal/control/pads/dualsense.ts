// DualSense, front view, drawn to its real size (Core 2.1.0): 160 × 106 mm, every control where it sits on the real
// pad (proportions checked on board T20Control, pads.py). Since 2.3.0 the traced drawing from his photo (`art`)
// is what Core shows; this measured one stays for the parts' list.
import { frame, mirror, polygon, smooth, type Point } from "./geometry";
import { dpad, DPAD_ON } from "./shared";
import type { Pad, Part } from "./types";
import { dualsense } from "./art/dualsense";

/** The right half of the outline, top centre clockwise to bottom centre, in mm from the centre line and the top. */
const HALF: Point[] = [[0, 7.4], [14, 7.1], [27, 6.6], [40, 5.1], [52, 4.6], [63, 7.0], [72, 13.6], [77.6, 24.5], [80, 38], [79.6, 52],
  [77.2, 68], [72.6, 85.5], [66.4, 98.8], [58.4, 106], [50.2, 105.2], [44.4, 99.6], [39.6, 90], [34, 80.8], [25.4, 75.4], [12.5, 73.4], [0, 73]];

const f = frame(160, 107, 2.95, 6);
const P = (x: number, y: number) => `${f.x(x)} ${f.y(y)}`;

/** L1 / R1: the band inside the top edge of each shoulder. */
const band = (side: 1 | -1) => smooth(f.at(([[34, 9], [46, 8], [57, 9], [66, 13.2], [72.6, 20.5]] as Point[]).map(([x, y]) => [x * side, y] as Point)), false);

/** The touchpad: straight top, sides leaning in, the bottom bowed down. */
const TOUCHPAD = `M${P(-27.6, 9.4)} L${P(27.6, 9.4)} Q${P(28.4, 9.6)} ${P(27.9, 13)} L${P(26.4, 37.4)} Q${P(25.6, 40.2)} ${P(13, 41.6)}`
  + ` Q${P(0, 44.4)} ${P(-13, 41.6)} Q${P(-25.6, 40.2)} ${P(-26.4, 37.4)} L${P(-27.9, 13)} Q${P(-28.4, 9.6)} ${P(-27.6, 9.4)} Z`;

/** The D-pad: four separate keys pointing in. */
const KEY: Point[] = [[-3.6, -11.8], [3.6, -11.8], [3.6, -5.6], [0, -2.7], [-3.6, -5.6]];
const DPAD = [0, 90, 180, 270].map((degrees) => {
  const r = degrees * Math.PI / 180;
  return polygon(KEY.map(([x, y]) => [f.x(-50 + x * Math.cos(r) - y * Math.sin(r)), f.y(37 + x * Math.sin(r) + y * Math.cos(r))] as Point));
}).join(" ");

/** The mute button under the PS button: a small pill. */
const pill = (cx: number, cy: number, w: number, h: number) => {
  const r = f.s(h / 2), x0 = f.x(cx - w / 2) + r, x1 = f.x(cx + w / 2) - r, top = f.y(cy - h / 2);
  return `M${x0} ${top} H${x1} A${r} ${r} 0 0 1 ${x1} ${top + 2 * r} H${x0} A${r} ${r} 0 0 1 ${x0} ${top} Z`;
};

const face = (id: string, x: number, y: number, label: string): Part => ({ id, shape: "circle", x: f.x(x), y: f.y(y), w: f.s(4.6), label, view: "front" });
const stick = (id: "ls" | "rs", x: number): Part => ({ id, shape: "stick", x: f.x(x), y: f.y(59), w: f.s(11.8) / 1.25, view: "front" });

export const pad: Pad = {
  kind: "dualsense", label: "DualSense", back: false, analog: true, rumble: true, sticks: ["ls", "rs"],
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "Cross"], ["b", "Circle"], ["x", "Square"], ["y", "Triangle"],
    ["lb", "L1"], ["rb", "R1"], ["lt", "L2"], ["rt", "R2"], ["l3", "L3"], ["r3", "R3"], ["view", "Create"], ["menu", "Options"], ["touchpad", "Touchpad"], ["capture", "Mute"], ["home", "PS"]],
  body: { front: smooth(f.at(mirror(HALF))) },
  // The light bar either side of the touchpad, and the mute button.
  detail: { front: `M${P(-30.2, 14)} L${P(-28.6, 37)} M${P(30.2, 14)} L${P(28.6, 37)} ${pill(0, 66.5, 6.4, 2.2)}` },
  parts: [
    { id: "lt", shape: "trigger", x: f.x(-47), y: f.y(-1.2), w: f.s(22), h: f.s(5.6), label: "L2", view: "front" },
    { id: "rt", shape: "trigger", x: f.x(47), y: f.y(-1.2), w: f.s(22), h: f.s(5.6), label: "R2", view: "front" },
    { id: "lb", shape: "path", d: band(-1), open: true, x: f.x(-56), y: f.y(9), view: "front" },
    { id: "rb", shape: "path", d: band(1), open: true, x: f.x(56), y: f.y(9), view: "front" },
    { id: "touchpad", shape: "path", d: TOUCHPAD, x: f.x(0), y: f.y(25), view: "front" },
    { id: "view", shape: "pill", x: f.x(-33.4), y: f.y(13.3), w: f.s(1.3), h: f.s(6.6), rotate: 18, view: "front" },
    { id: "menu", shape: "pill", x: f.x(33.4), y: f.y(13.3), w: f.s(1.3), h: f.s(6.6), rotate: -18, view: "front" },
    { id: "dpad", shape: "path", d: DPAD, x: f.x(-50), y: f.y(37), view: "front" },
    face("y", 50, 28, "△"), face("b", 59, 37, "○"), face("a", 50, 46, "✕"), face("x", 41, 37, "□"),
    stick("ls", -24.5), stick("rs", 24.5),
    { id: "home", shape: "circle", x: f.x(0), y: f.y(59.2), w: f.s(3.7), label: "", view: "front" },
  ],
  art: { front: dualsense, map: { ...DPAD_ON("dpad"), lt: "trigger-l2", rt: "trigger-r2", lb: "bumper-l1", rb: "bumper-r1", touchpad: "touchpad", view: "btn-create", menu: "btn-options", ls: "stick-l", rs: "stick-r", l3: "stick-l", r3: "stick-r", home: "btn-ps", capture: "btn-mute", y: "btn-triangle", x: "btn-square", b: "btn-circle", a: "btn-cross" } },
};
