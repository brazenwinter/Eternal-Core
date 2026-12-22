import assert from "node:assert/strict";
import test from "node:test";
import { AUTOPLAY_MS, bestIsReady, nextPhase, ringFill, secondsLeft } from "./eternal/streams/autoplayRules.ts";

test("the countdown reads 4, 3, 2, 1, then plays", () => {
  assert.deepEqual([0, 900, 1100, 2500, 3999, 4000].map((ms) => secondsLeft(ms)), [4, 4, 3, 2, 1, 0]);
  assert.equal(ringFill(AUTOPLAY_MS / 2), 0.5);
  assert.equal(ringFill(AUTOPLAY_MS * 2), 1);
});

test("it waits for a Best match and for the opening press to settle", () => {
  assert.equal(bestIsReady(false, true, 0), false);
  assert.equal(bestIsReady(true, false, 1000), false);
  assert.equal(bestIsReady(true, false, 4000), true);
  assert.equal(bestIsReady(true, true, 0), true);
  assert.equal(nextPhase("waiting", { ready: true, idleMs: 100, elapsedMs: 0 }), "waiting");
  assert.equal(nextPhase("waiting", { ready: true, idleMs: 800, elapsedMs: 0 }), "counting");
  // The opening press's release doesn't count; a move once it has settled does.
  assert.equal(nextPhase("waiting", { ready: false, idleMs: 1900, elapsedMs: 0, sinceArmMs: 2000 }), "waiting");
  assert.equal(nextPhase("waiting", { ready: false, idleMs: 200, elapsedMs: 0, sinceArmMs: 2000 }), "stopped");
});

test("any button stops it; untouched, it plays after four seconds", () => {
  assert.equal(nextPhase("counting", { ready: true, idleMs: 300, elapsedMs: 2000 }), "stopped");
  assert.equal(nextPhase("counting", { ready: true, idleMs: 2600, elapsedMs: 2000 }), "counting");
  assert.equal(nextPhase("counting", { ready: true, idleMs: 4600, elapsedMs: 4000 }), "done");
  assert.equal(nextPhase("stopped", { ready: true, idleMs: 9000, elapsedMs: 9000 }), "stopped");
});
