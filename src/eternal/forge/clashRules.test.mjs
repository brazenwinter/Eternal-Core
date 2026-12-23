// Run with: node --experimental-strip-types --test src/eternal/forge/clashRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { clashPair, otherOf, sortClashes } from "./clashRules.ts";

const clashes = [
  { rel: "b.dds", mods: ["me", "x"], winner: "x" },
  { rel: "c.esp", mods: ["me", "y"], winner: "me" },
  { rel: "a.dds", mods: ["me", "x"], winner: "me" },
];

test("clashes come grouped by the other mod, files in name order", () => {
  assert.deepEqual(sortClashes(clashes, "me").map((clash) => clash.rel), ["a.dds", "b.dds", "c.esp"]);
});

test("the pair under the focus, side by side, with who wins how many", () => {
  const sorted = sortClashes(clashes, "me");
  const pair = clashPair(sorted, 1, "me");
  assert.equal(pair.other, "x");
  assert.equal(pair.files.length, 2);
  assert.equal(pair.mineWins, 1);
  assert.equal(pair.otherWins, 1);
  assert.equal(clashPair(sorted, 2, "me").other, "y");
  assert.equal(clashPair(sorted, null, "me"), null);
  assert.equal(otherOf({ rel: "z", mods: ["x", "y"], winner: "y" }, "me"), "x");
});
