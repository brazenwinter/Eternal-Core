// Core 3.3.0 (R1, R2): when Core asks the TV to come on. Run with: node --test src/eternal/motion/lgtvRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { DARK_AFTER_IDLE_MS, HIS_OFF_SETTLE_MS, newWake, PRESS_GAP_MS, relightAfterHisOff, relightOnPress, tvIsBack, wakeWords } from "./lgtvRules.ts";

test("R2: a press after the screensaver turned the TV off, or after a long quiet spell, brings it back", () => {
  assert.equal(relightOnPress({ offByCore: true, idleBeforeMs: 1000, sinceLastAskMs: Infinity }), true);
  assert.equal(relightOnPress({ offByCore: false, idleBeforeMs: DARK_AFTER_IDLE_MS, sinceLastAskMs: Infinity }), true);
  assert.equal(relightOnPress({ offByCore: false, idleBeforeMs: 60_000, sinceLastAskMs: Infinity }), false);
  // Never more than once a minute.
  assert.equal(relightOnPress({ offByCore: true, idleBeforeMs: DARK_AFTER_IDLE_MS, sinceLastAskMs: PRESS_GAP_MS - 1 }), false);
});

test("R1: one wake for Windows' resume report and the timer gap; the log says who turned the TV on", () => {
  assert.equal(newWake(5_000), false);
  assert.equal(newWake(45_000), true);
  assert.equal(wakeWords("done", "core"), "Core turned the TV on");
  assert.equal(wakeWords("done", "already"), "the TV was already on");
  assert.equal(wakeWords("done", "screen"), "Core turned the TV's screen back on");
  assert.equal(wakeWords("inUse"), "inUse");
});

test("a TV he turned off from Core comes back with a later press, not with the one that closes the card", () => {
  const later = { sinceOffMs: HIS_OFF_SETTLE_MS, sincePressAskMs: PRESS_GAP_MS, onMonitor: false };
  assert.equal(relightAfterHisOff(later), true);
  assert.equal(relightAfterHisOff({ ...later, sinceOffMs: 2000 }), false);
  assert.equal(relightAfterHisOff({ ...later, sincePressAskMs: 5000 }), false);
  assert.equal(relightAfterHisOff({ ...later, onMonitor: true }), false, "a film on the monitor, the TV off on purpose");
});

test("a TV he turned on himself for something else is his again: no press wakes it once he turns it off there", () => {
  assert.equal(tvIsBack("done", "core"), true);
  assert.equal(tvIsBack("inUse", "other"), true);
  assert.equal(tvIsBack("inUse"), false, "its power state couldn't be read: it may still be dark");
  assert.equal(tvIsBack("unreachable"), false);
});
