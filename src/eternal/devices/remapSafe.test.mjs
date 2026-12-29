// Core 3.4.0 (code check 55): remapping in Core never leaves a controller with no Select (A) or Back (B) button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planButton } from "./remapPlan.ts";

const base = { 0: "a", 1: "b", 2: "x", 3: "y", 4: "lb", 5: "rb", 6: "lt", 7: "rt", 10: "l3", 11: "r3" };

test("giving A's button another action swaps the two", () => {
  const next = planButton({ ...base }, 0, "x");
  assert.equal(next?.[0], "x");
  assert.equal(next?.[2], "a");
});

test("Back is protected the same way", () => {
  const next = planButton({ ...base }, 1, "y");
  assert.equal(next?.[1], "y");
  assert.equal(next?.[3], "b");
});

test("a map with no Select or no Back is refused", () => {
  assert.equal(planButton({ ...base }, 0, "none"), null);
  assert.equal(planButton({ ...base }, 1, "home"), null);
  // A second Select elsewhere makes the change safe.
  const two = planButton({ ...base }, 2, "a");
  assert.ok(two);
  assert.deepEqual(planButton(two, 0, "none")?.[2], "a");
});
