// Core 3.2.0: any press at all stops Ways to watch's countdown. Run with: node --test src/eternal/controls/rawPress.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { newPress, padSignature } from "./rawPress.ts";

const pad = (down = [], axes = [0, 0, 0, 0], count = 24) =>
  padSignature(Array.from({ length: count }, (_, index) => ({ pressed: down.includes(index) })), axes);

test("every button the pad reports is a press: face buttons, D-pad, shoulders, triggers, Start, View, stick clicks, paddles", () => {
  const rest = pad();
  // Standard order: A B X Y, L1 R1, L2 R2, View Start, L3 R3, D-pad 12-15, Home 16, touchpad 17, then Core's extra slots.
  for (let index = 0; index < 24; index++) assert.ok(newPress(rest, pad([index])), `button ${index}`);
});

test("a stick moved is a press; a stick resting off centre, or letting go, is not", () => {
  const rest = pad();
  assert.ok(newPress(rest, pad([], [0.8, 0, 0, 0])), "left stick");
  assert.ok(newPress(rest, pad([], [0, 0, 0, -0.9])), "right stick");
  assert.ok(!newPress(rest, pad([], [0.2, 0.1, 0.15, 0])), "a drifting stick");
  const leaning = pad([], [0.8, 0, 0, 0]);
  assert.ok(!newPress(leaning, leaning), "held still where it was");
  assert.ok(!newPress(pad([0, 4]), pad([0])), "letting go of a button");
  assert.ok(newPress(pad([0]), pad([0, 1])), "a second button while one is held");
});

test("odd pads: fewer buttons, missing or broken axes", () => {
  assert.equal(padSignature([{ pressed: true }], []), 1);
  assert.equal(padSignature([], [Number.NaN, 1, Number.NaN, Number.NaN]), 0);
});
