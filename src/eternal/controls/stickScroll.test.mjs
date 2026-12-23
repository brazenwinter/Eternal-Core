// Core 2.4.0: the shared right-stick scroll (stickScrollCurve.ts). His 2.3.0 note: Settings' right stick is "super slow".
// The review's proof: full tilt crosses Settings › Controllers (about three screens) in under 1.5 s.
import assert from "node:assert/strict";
import test from "node:test";
import { createStickScroller, stickScrollSpeed, stickScrollStep, STICK_SCROLL_DEAD_ZONE, STICK_SCROLL_FASTEST, STICK_SCROLL_FULL }
  from "./stickScrollCurve.ts";

test("nothing inside the dead zone, then slow, then fast: always faster with more tilt", () => {
  assert.equal(stickScrollSpeed(0), 0);
  assert.equal(stickScrollSpeed(STICK_SCROLL_DEAD_ZONE), 0);
  assert.equal(stickScrollSpeed(-0.1), 0);
  let before = 0;
  for (let tilt = 0.16; tilt <= 1.0001; tilt += 0.02) {
    const speed = stickScrollSpeed(tilt);
    assert.ok(speed > before, `speed rises at ${tilt.toFixed(2)}`);
    before = speed;
  }
  assert.ok(stickScrollSpeed(0.2) < 30, "a light tilt reads slowly");
  assert.ok(stickScrollSpeed(1) >= 175 && stickScrollSpeed(1) <= 200, "175 to 200 rem/s at full tilt");
  assert.equal(stickScrollSpeed(-1), -stickScrollSpeed(1), "up is the same speed the other way");
});

test("held at full tilt, it speeds up after 0.6 s, to 300 rem/s by 1.1 s", () => {
  assert.equal(stickScrollSpeed(1, 500), STICK_SCROLL_FULL);
  assert.ok(stickScrollSpeed(1, 850) > STICK_SCROLL_FULL && stickScrollSpeed(1, 850) < STICK_SCROLL_FASTEST);
  assert.equal(stickScrollSpeed(1, 1100), STICK_SCROLL_FASTEST);
  assert.equal(stickScrollSpeed(0.8, 5000), stickScrollSpeed(0.8), "no extra speed below 90 %");
});

test("a frame's step is speed × time × rem, and a long hitch doesn't jump the page", () => {
  assert.equal(stickScrollStep(1, 0.016, 16), STICK_SCROLL_FULL * 0.016 * 16);
  assert.equal(stickScrollStep(1, 2, 16), stickScrollStep(1, 0.05, 16));
  assert.equal(stickScrollStep(1, -1, 16), 0);
});

function fakeBox(height) {
  return { top: 0, max: height, scrollBy({ top, behavior }) { assert.equal(behavior, "instant"); this.top = Math.max(0, Math.min(this.max, this.top + top)); } };
}

test("full tilt crosses Settings › Controllers (three 1080p screens) in under 1.5 s", () => {
  let now = 0;
  const scroll = createStickScroller(() => now);
  const box = fakeBox(3 * 1080);
  let frames = 0;
  while (box.top < box.max && frames < 600) { now += 1000 / 60; scroll(box, 1, 1 / 60, 16); frames++; }
  const seconds = frames / 60;
  assert.ok(seconds < 1.5, `took ${seconds.toFixed(2)} s`);
});

test("a light tilt still moves (the part of a pixel left over is kept)", () => {
  let now = 0;
  const scroll = createStickScroller(() => now);
  const box = fakeBox(10_000);
  for (let i = 0; i < 60; i++) { now += 1000 / 60; scroll(box, 0.17, 1 / 60, 16); }
  assert.ok(box.top >= 300 && box.top <= 450, `moved ${box.top} px in a second`);
});

test("the full-tilt boost starts over after the stick goes back to rest", () => {
  let now = 0;
  const scroll = createStickScroller(() => now);
  const box = fakeBox(1e9);
  for (let i = 0; i < 90; i++) { now += 1000 / 60; scroll(box, 1, 1 / 60, 16); }
  now += 500; // at rest: no frames
  const before = box.top;
  now += 1000 / 60;
  scroll(box, 1, 1 / 60, 16);
  assert.ok(box.top - before <= Math.ceil(STICK_SCROLL_FULL * 16 / 60) + 1, "back to the full-tilt speed, not the boost");
});
