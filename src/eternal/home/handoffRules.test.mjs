// Run with: node --experimental-strip-types --test src/eternal/home/handoffRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { handoffPair } from "./handoffRules.ts";

test("store shown on Home: the store names line up, nothing is faded", () => {
  assert.deepEqual(handoffPair(["Steam", "Suspended · 12 min ago"], ["Steam", "RPG", "Suspended · 12 min ago"]), { home: 0, page: 0, storeOff: false });
});

test("store hidden on Home: Suspended lines up with Suspended and Steam fades (2.5.0)", () => {
  assert.deepEqual(handoffPair(["Suspended · 12 min ago"], ["Steam", "RPG", "Suspended · 12 min ago"]), { home: 0, page: 2, storeOff: true });
  assert.deepEqual(handoffPair(["RPG", "Suspended · 12 min ago"], ["Steam", "RPG", "Suspended · 12 min ago"]), { home: 0, page: 1, storeOff: true });
});

test("nothing in common: no glide", () => {
  assert.equal(handoffPair(["New"], ["Steam"]), null);
  assert.equal(handoffPair([], ["Steam"]), null);
});
