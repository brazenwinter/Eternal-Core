// Core 3.4.0 (drawing 38). Run with: node --test src/eternal/streams/searchRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { backClears, didYouMean, distance, plain } from "./searchRules.ts";

test("plain words", () => assert.equal(plain("  Amélie: The Film! "), "amelie the film"));
test("edit distance", () => {
  assert.equal(distance("winetr lien", "winter line"), 4);
  assert.equal(distance("abc", "abc"), 0);
  assert.equal(distance("a", "abcdefghij", 3), 4);
});
test("did you mean the closest known title", () => {
  assert.equal(didYouMean("winetr lien", ["Low Orbit", "Winter Line", "The Glass Orchard"]), "Winter Line");
  assert.equal(didYouMean("zzzzzz", ["Winter Line"]), null);
  assert.equal(didYouMean("wi", ["Winter Line"]), null);
});
test("B clears the word first", () => {
  assert.equal(backClears("winter", ""), true);
  assert.equal(backClears("", "winter"), true);
  assert.equal(backClears(" ", ""), false);
});
