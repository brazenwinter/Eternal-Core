// Core 2.5.0 (2.4.0 tour, "The core logo animations are a bit too small to ever be noticed"; board T24Logo, signed off):
// the same 32 px at rest; Play, a notice, Activities opening and Jarvis answering grow the orb 1.6 times for half a second
// with a crimson glow, the ball takes a short arc on the front of the ring, and the sparks are three times today's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const moon = readFileSync(new URL("./moon.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a moment: 1.6 times for half a second, then back, never two within 1.2 s", () => {
  assert.match(moon, /export const MOMENT = \{ scale: 1\.6, growMs: 500, settleMs: 500, arcDegrees: 70, gapMs: 1200 \} as const;/);
  assert.match(moon, /drop-shadow\(0 0 \.5rem rgb\(224 49 74/, "a soft crimson glow");
});

test("sparks three times today's, with a longer tail; row sparks unchanged", () => {
  const sizes = moon.match(/export const SPARKS = \{ row: \[(.*?)\], moment: \[(.*?)\] \} as const;/);
  assert.ok(sizes);
  const row = sizes[1].split(",").map(Number);
  const moment = sizes[2].split(",").map(Number);
  assert.deepEqual(row, [8, 5, 3]);
  assert.deepEqual(moment.slice(0, 3), row.map((size) => size * 3));
  assert.ok(moment.length > row.length, "a longer tail");
});

test("the ball's arc stays on the front of the ring (0° to 180°), never from the top hop", () => {
  const arc = moon.slice(moon.indexOf("function momentArc"), moon.indexOf("export function coreMoment"));
  assert.match(arc, /if \(onTop\(from\)\) return;/);
  assert.match(arc, /at \+ MOMENT\.arcDegrees <= 180 \? at \+ MOMENT\.arcDegrees : at - MOMENT\.arcDegrees/);
});

test("the four moments are wired: Play, a notice, Activities opening, Jarvis answering", () => {
  assert.match(moon, /coreMoment\("play"/);
  assert.match(moon, /coreMoment\("jarvis"/);
  const drop = readFileSync(new URL("./NoticeDrop.tsx", import.meta.url), "utf8");
  assert.match(drop, /coreMoment\("notice"/);
  const activities = readFileSync(new URL("./CoreActivities.tsx", import.meta.url), "utf8");
  assert.match(activities, /coreMoment\("activities"/);
  // Rests with reduced motion, while a game or video holds the animations, and in Aster mode (idle()).
  assert.match(moon, /function idle\(\) \{\n  return !enabled \|\| !svg \|\| reducedMotion\(\) \|\| animationsHeld\(\) \|\| !coreMarksOn\(\);/);
});
