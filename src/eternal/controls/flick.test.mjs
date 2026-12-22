// Core 2.3.0: the right stick's flick that clears a notice (map.ts isFlick): out past 80 % sideways and back to rest within
// 0.3 s. A slow lean, a push that stays out, an up/down push and a push under 80 % are not flicks. And a finger's swipe.
import assert from "node:assert/strict";
import test from "node:test";
import { isFlick, isSwipe } from "./map.ts";

const run = (points) => points.map(([t, x, y = 0]) => ({ t, x, y }));

test("a fast push past 0.8 and back within 0.3 s is a flick, to either side", () => {
  assert.equal(isFlick(run([[0, 0], [16, .5], [33, .92], [80, .95], [140, .4], [160, 0]])), 1);
  assert.equal(isFlick(run([[0, 0], [16, -.6], [40, -1], [120, -.2], [140, 0]])), -1);
});

test("a slow lean is not a flick", () => {
  assert.equal(isFlick(run([[0, 0], [100, .5], [300, .9], [500, .9], [700, 0]])), 0);
});

test("a push that stays out is not a flick", () => {
  assert.equal(isFlick(run([[0, 0], [20, .95], [400, .95], [800, .95]])), 0);
});

test("an up or down push is not a flick", () => {
  assert.equal(isFlick(run([[0, 0], [20, .1, .95], [100, .1, .9], [150, 0, 0]])), 0);
  assert.equal(isFlick(run([[0, 0], [20, .85, .9], [100, .8, .95], [150, 0, 0]])), 0);
});

test("a push under 0.8 is not a flick", () => {
  assert.equal(isFlick(run([[0, 0], [20, .7], [100, .75], [150, 0]])), 0);
});

test("a finger's swipe: far enough and mostly sideways", () => {
  assert.equal(isSwipe(200, 10, 480), 1);
  assert.equal(isSwipe(-180, 20, 480), -1);
  assert.equal(isSwipe(40, 0, 480), 0);
  assert.equal(isSwipe(200, 180, 480), 0);
});
