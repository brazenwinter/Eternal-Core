// Core 4.0.0 (room slice, board M40Setup). Run with: node --test src/eternal/screens/setup/setupRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { DOCK_SCALES, FLOOR_PX, SETUP_STEPS, SMALLEST_LINE_PX, nextScale, restRows, safeScale, scaleFill, setupDue } from "./setupRules.ts";

test("three steps: where, how big, the rest", () => assert.deepEqual([...SETUP_STEPS], ["where", "size", "rest"]));

test("nothing is ever drawn under 40 px at any step of the slider", () => {
  assert.equal(DOCK_SCALES.length, 5, "the drawing's five places");
  for (const scale of DOCK_SCALES) assert.ok(SMALLEST_LINE_PX * scale >= FLOOR_PX, `${scale}`);
  assert.ok(DOCK_SCALES.includes(1), "the drawn size is one of them");
});

test("Left and Right move one place and stop at the ends; odd values land inside", () => {
  assert.equal(nextScale(1, 1), DOCK_SCALES[2]);
  assert.equal(nextScale(1, -1), DOCK_SCALES[0]);
  assert.equal(nextScale(DOCK_SCALES[0], -1), DOCK_SCALES[0]);
  assert.equal(nextScale(DOCK_SCALES[4], 1), DOCK_SCALES[4]);
  assert.equal(safeScale(0.2), DOCK_SCALES[0], "never under the floor");
  assert.equal(safeScale(9), DOCK_SCALES[4]);
  assert.equal(safeScale("big"), 1);
  assert.equal(scaleFill(DOCK_SCALES[3]), 0.75, "as drawn: three of four gaps");
});

test("it shows once per new monitor, and never without one", () => {
  assert.ok(setupDue("mon-1", []));
  assert.ok(!setupDue("mon-1", ["mon-1"]));
  assert.ok(setupDue("mon-2", ["mon-1"]), "a new monitor");
  assert.ok(!setupDue(null, []), "no monitor: none of this exists");
});

test("step 3 words its answers as drawn, never above 120 Hz", () => {
  const rows = restRows({ brightness: true, hz: 120, evening: true });
  assert.deepEqual(rows.map((r) => r.value), ["Works", "120 Hz", "On"]);
  assert.equal(restRows({ brightness: false, hz: 180, evening: false })[1].value, "120 Hz");
  assert.equal(restRows({ brightness: null, hz: null, evening: true })[0].value, "Trying");
});
