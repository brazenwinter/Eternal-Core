// Core 3.4.0 (Core's own update notice): one notice per version, held during a game.
import { test } from "node:test";
import assert from "node:assert/strict";
import { noticePlan, sleptBetween, SLEPT_GAP_MS } from "./updateRules.ts";

test("a new version shows once, waits during a game, and isn't told twice", () => {
  assert.equal(noticePlan({ version: "3.5.0", toldFor: null, gameRunning: false }), "show");
  assert.equal(noticePlan({ version: "3.5.0", toldFor: null, gameRunning: true }), "hold");
  assert.equal(noticePlan({ version: "3.5.0", toldFor: "3.5.0", gameRunning: false }), "none");
  assert.equal(noticePlan({ version: null, toldFor: null, gameRunning: false }), "none");
  assert.equal(noticePlan({ version: "3.5.1", toldFor: "3.5.0", gameRunning: false }), "show");
});

test("a late tick means the PC slept", () => {
  assert.equal(sleptBetween(0, 60_000), false);
  assert.equal(sleptBetween(0, SLEPT_GAP_MS), true);
});
