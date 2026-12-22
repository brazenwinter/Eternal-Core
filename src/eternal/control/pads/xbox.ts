// Xbox Series controller, front view, drawn to its real size (Core 2.1.0): 153 × 103 mm, every control where it sits on
// the real pad (proportions checked on board T20Control, pads.py). Since 2.3.0 the traced drawing from his photo (`art`)
// is what Core shows; this measured one stays for the parts' list.
import { frame, mirror, polygon, smooth, type Point } from "./geometry";
import { dpad, DPAD_ON } from "./shared";
import type { Pad, Part } from "./types";
import { xboxSeries } from "./art/xbox-series";

/** The right half of the outline, top centre clockwise to bottom centre, in mm from the centre line and the top. */
const HALF: Point[] = [[0, 11], [14, 10.4], [28, 7.6], [40, 5.2], [52, 6.2], [62, 10.5], [70, 18.5], [74.6, 30], [76.2, 44], [75.4, 60],
  [71.6, 77], [66.4, 91], [59.6, 100.6], [51.5, 103.2], [43.6, 101], [38, 93.5], [32.6, 83.5], [25, 76.4], [12.5, 72.8], [0, 72.2]];

const f = frame(153, 104, 3.05, 4);
const P = (x: number, y: number) => `${f.x(x)} ${f.y(y)}`;

/** LB / RB: the band inside the top edge of each shoulder. */
const band = (side: 1 | -1) => smooth(f.at(([[19, 11.9], [31, 9.6], [44, 9.3], [56, 12.2], [64.5, 18.2], [68.6, 24.5]] as Point[])
  .map(([x, y]) => [x * side, y] as Point)), false);

/** The D-pad's cross (it sits on a round dish, drawn as detail). */
const A = 3.7, L = 8.6;
const CROSS = polygon(([[-A, -L], [A, -L], [A, -A], [L, -A], [L, A], [A, A], [A, L], [-A, L], [-A, A], [-L, A], [-L, -A], [-A, -A]] as Point[])
  .map(([x, y]) => [f.x(-20 + x), f.y(58 + y)] as Point));
const circle = (x: number, y: number, r: number) => `M${f.x(x - r)} ${f.y(y)} a${f.s(r)} ${f.s(r)} 0 1 0 ${f.s(2 * r)} 0 a${f.s(r)} ${f.s(r)} 0 1 0 ${-f.s(2 * r)} 0`;

const face = (id: string, x: number, y: number, label: string, tint: string): Part => ({ id, shape: "circle", x: f.x(x), y: f.y(y), w: f.s(4.6), label, tint, view: "front" });
const stick = (id: "ls" | "rs", x: number, y: number): Part => ({ id, shape: "stick", x: f.x(x), y: f.y(y), w: f.s(11.6) / 1.25, view: "front" });

export const pad: Pad = {
  kind: "xbox", label: "Xbox Series", back: false, analog: true, rumble: true, sticks: ["ls", "rs"],
  names: [["ls", "Left stick"], ["rs", "Right stick"], ...dpad, ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"],
    ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"], ["l3", "Left stick press"], ["r3", "Right stick press"], ["view", "View"], ["menu", "Menu"], ["capture", "Share"], ["home", "Xbox"]],
  body: { front: smooth(f.at(mirror(HALF))) },
  // The D-pad's dish, and the headset jack and expansion port on the bottom edge.
  detail: { front: `${circle(-20, 58, 10.6)} M${P(-5, 72.6)} L${P(5, 72.6)}` },
  parts: [
    { id: "lt", shape: "trigger", x: f.x(-46), y: f.y(-.6), w: f.s(22), h: f.s(5.6), label: "LT", view: "front" },
    { id: "rt", shape: "trigger", x: f.x(46), y: f.y(-.6), w: f.s(22), h: f.s(5.6), label: "RT", view: "front" },
    { id: "lb", shape: "path", d: band(-1), open: true, x: f.x(-50), y: f.y(11), view: "front" },
    { id: "rb", shape: "path", d: band(1), open: true, x: f.x(50), y: f.y(11), view: "front" },
    stick("ls", -40, 36), stick("rs", 20, 58),
    { id: "dpad", shape: "path", d: CROSS, x: f.x(-20), y: f.y(58), view: "front" },
    face("a", 40, 44.6, "A", "#1f6b48"), face("b", 48.6, 36, "B", "#8a1f2e"), face("x", 31.4, 36, "X", "#1e4c8a"), face("y", 40, 27.4, "Y", "#8a6d1f"),
    { id: "view", shape: "circle", x: f.x(-10.6), y: f.y(36), w: f.s(2.9), view: "front" },
    { id: "menu", shape: "circle", x: f.x(10.6), y: f.y(36), w: f.s(2.9), view: "front" },
    { id: "capture", shape: "pill", x: f.x(0), y: f.y(45.3), w: f.s(3.1), h: f.s(3.4), view: "front" },
    { id: "home", shape: "circle", x: f.x(0), y: f.y(20), w: f.s(6.6), label: "", view: "front" },
  ],
  art: { front: xboxSeries, map: { ...DPAD_ON("dpad"), lt: "trigger-lt", rt: "trigger-rt", lb: "bumper-lb", rb: "bumper-rb", ls: "stick-l", rs: "stick-r", l3: "stick-l", r3: "stick-r", home: "btn-guide", view: "btn-view", menu: "btn-menu", capture: "btn-share", a: "btn-a", b: "btn-b", x: "btn-x", y: "btn-y" } },
};
