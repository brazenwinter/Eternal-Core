// Run with: node --experimental-strip-types --test src/eternal/forge/nav.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { appendListings, browseSlots, gridMove, listMove, nearEnd, openingTab, shownTab, swapped } from "./nav.ts";

test("a list stops at both ends", () => {
  assert.equal(listMove(0, 3, "up"), "edge");
  assert.equal(listMove(0, 3, "down"), 1);
  assert.equal(listMove(2, 3, "down"), "edge");
  assert.equal(listMove(0, 0, "down"), "edge");
});

test("the Browse grid moves by row and lands on a short last row", () => {
  // 4 across, 10 cards: rows 0-3, 4-7, 8-9
  assert.equal(gridMove(1, 10, 4, "down"), 5);
  assert.equal(gridMove(6, 10, 4, "down"), 9);
  assert.equal(gridMove(9, 10, 4, "down"), "edge");
  assert.equal(gridMove(9, 10, 4, "up"), 5);
  assert.equal(gridMove(2, 10, 4, "up"), "edge");
  assert.equal(gridMove(3, 10, 4, "right"), "edge");
  assert.equal(gridMove(4, 10, 4, "left"), "edge");
  assert.equal(gridMove(5, 10, 4, "left"), 4);
  assert.equal(gridMove(9, 10, 4, "right"), "edge");
  assert.equal(gridMove(0, 0, 4, "down"), "edge");
});

test("more results are asked for on the last row only", () => {
  assert.equal(nearEnd(5, 10, 4), false);
  assert.equal(nearEnd(8, 10, 4), true);
  assert.equal(nearEnd(0, 2, 4), true);
  assert.equal(nearEnd(0, 0, 4), false);
});

test("a tab the game doesn't have falls back to Installed", () => {
  const rom = ["installed", "browse", "saves"];
  assert.equal(shownTab("order", rom, "installed"), "installed");
  assert.equal(shownTab("saves", rom, "installed"), "saves");
});

test("a second page adds only new mods", () => {
  const first = [{ source: "nexus", id: "1" }, { source: "nexus", id: "2" }];
  const { items, added } = appendListings(first, [{ source: "nexus", id: "2" }, { source: "thunderstore", id: "2" }]);
  assert.equal(added, 1);
  assert.deepEqual(items.map((entry) => `${entry.source}:${entry.id}`), ["nexus:1", "nexus:2", "thunderstore:2"]);
  assert.equal(appendListings(first, []).added, 0);
});

test("load order swaps neighbours and stops at the ends", () => {
  assert.deepEqual(swapped(["a", "b", "c"], 1, -1), ["b", "a", "c"]);
  assert.deepEqual(swapped(["a", "b", "c"], 1, 1), ["a", "c", "b"]);
  assert.equal(swapped(["a", "b", "c"], 0, -1), null);
  assert.equal(swapped(["a", "b", "c"], 2, 1), null);
});

test("Browse: mods first, the key card only when asked for, From your phone last (2.5.0)", () => {
  const plain = browseSlots(3, false);
  assert.deepEqual([plain.count, plain.key, plain.phone], [4, -1, 3]);
  assert.deepEqual([0, 1, 2, 3].map(plain.listing), [0, 1, 2, -1]);
  const nexus = browseSlots(3, true);
  assert.deepEqual([nexus.count, nexus.key, nexus.phone], [5, 0, 4]);
  assert.deepEqual([0, 1, 2, 3, 4].map(nexus.listing), [-1, 0, 1, 2, -1]);
  const none = browseSlots(0, false);
  assert.deepEqual([none.count, none.phone, none.listing(0)], [1, 0, -1]);
});

test("Forge opens on Browse when the game has no mods, unless a tab was asked for (2.5.0)", () => {
  assert.equal(openingTab(null, 0, "browse"), "browse");
  assert.equal(openingTab(null, 3, "browse"), null);
  assert.equal(openingTab("updates", 0, "browse"), "updates");
});
