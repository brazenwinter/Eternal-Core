// Parts several of the first (2.0.0) drawings share: the classic two-handled outline, shoulders, face buttons, the
// D-pad and sticks, in the 640 × 360 box. Each pad's own file uses what fits it.
import type { Part } from "./types";

const DPAD = ["up", "Up"], DOWN = ["down", "Down"], LEFT = ["left", "Left"], RIGHT = ["right", "Right"];
export const dpad = [DPAD, DOWN, LEFT, RIGHT] as [string, string][];

// A classic two-handled pad outline, shared by several drawings with small changes.
export const HANDLES = "M120 90 Q320 40 520 90 Q610 120 600 230 Q590 320 520 320 Q470 320 440 260 L200 260 Q170 320 120 320 Q50 320 40 230 Q30 120 120 90Z";
export const TOP = (left: string, right: string, view: "front" | "back" = "front"): Part[] => [
  { id: "lb", shape: "trigger", x: 150, y: 66, w: 120, h: 24, label: left, view },
  { id: "rb", shape: "trigger", x: 490, y: 66, w: 120, h: 24, label: right, view },
];
export const TRIGGERS = (left: string, right: string): Part[] => [
  { id: "lt", shape: "trigger", x: 150, y: 36, w: 104, h: 22, label: left, view: "front" },
  { id: "rt", shape: "trigger", x: 490, y: 36, w: 104, h: 22, label: right, view: "front" },
];
export const FACE = (a: string, b: string, x: string, y: string, tint = false): Part[] => [
  { id: "a", shape: "circle", x: 470, y: 196, w: 30, label: a, view: "front", tint: tint ? "#1f6b48" : undefined },
  { id: "b", shape: "circle", x: 506, y: 160, w: 30, label: b, view: "front", tint: tint ? "#8a1f2e" : undefined },
  { id: "x", shape: "circle", x: 434, y: 160, w: 30, label: x, view: "front", tint: tint ? "#1e4c8a" : undefined },
  { id: "y", shape: "circle", x: 470, y: 124, w: 30, label: y, view: "front", tint: tint ? "#8a6d1f" : undefined },
];
export const DPAD_PART = (x: number, y: number): Part => ({ id: "dpad", shape: "dpad", x, y, w: 64, view: "front" });
export const STICK = (id: "ls" | "rs", x: number, y: number, label?: string): Part => ({ id, shape: "stick", x, y, w: 30, label, view: "front" });

/** 2.3.0, traced drawings: the D-pad and its four directions all light one traced D-pad. */
export const DPAD_ON = (part: string) => ({ dpad: part, up: part, down: part, left: part, right: part });
