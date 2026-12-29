// Core 3.4.0: the Frame generation tile's rules (board M34FrameGen, tour 13 and 14).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as rules from "./frameGenRules.ts";

const pc = { emulated: false, dx12: true, antiCheat: false, optiSupported: true, losslessInstalled: true };

test("a DirectX 12 game with no anti-cheat offers both kinds", () => {
  assert.deepEqual(rules.frameGenSteps(pc), ["off", "opti", "x2", "x3"]);
});

test("DirectX 11, anti-cheat, unknown and emulated games offer Lossless Scaling only", () => {
  assert.deepEqual(rules.frameGenSteps({ ...pc, dx12: false }), ["off", "x2", "x3"]);
  assert.deepEqual(rules.frameGenSteps({ ...pc, antiCheat: true }), ["off", "x2", "x3"]);
  assert.deepEqual(rules.frameGenSteps({ ...pc, dx12: null }), ["off", "x2", "x3"]);
  assert.deepEqual(rules.frameGenSteps({ ...pc, emulated: true }), ["off", "x2", "x3"]);
  assert.deepEqual(rules.frameGenSteps({ ...pc, dx12: false, losslessInstalled: false }), ["off"]);
});

test("A steps Off, OptiScaler, x2, x3 and back to Off", () => {
  const steps = rules.frameGenSteps(pc);
  assert.equal(rules.frameGenNext(steps, "off"), "opti");
  assert.equal(rules.frameGenNext(steps, "opti"), "x2");
  assert.equal(rules.frameGenNext(steps, "x3"), "off");
  assert.equal(rules.frameGenNext(steps, "x4"), "off");
});

test("what shows: OptiScaler's frames first, then Lossless Scaling while the game is on its list", () => {
  assert.equal(rules.frameGenNow("fsr", true, "x2"), "opti");
  assert.equal(rules.frameGenNow("off", true, "x3"), "x3");
  assert.equal(rules.frameGenNow(undefined, false, "x3"), "off");
});

test("taking OptiScaler out waits while the game is open, and runs once it closes", () => {
  assert.equal(rules.removalWaits("a", ["a", "b"]), true);
  assert.equal(rules.removalWaits("c", ["a"]), false);
  assert.deepEqual(rules.removalsDue(["a", "c"], ["a"]), ["c"]);
});
