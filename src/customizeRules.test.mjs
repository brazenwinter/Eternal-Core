import assert from "node:assert/strict";
import test from "node:test";
import { customizeLayout, cycleValue, gridMove } from "./eternal/game/customizeRules.ts";

test("a value button moves to the next choice and wraps", () => {
  assert.equal(cycleValue([20, 40, 50, 60, 80, 100], 40), 50);
  assert.equal(cycleValue([20, 40, 50, 60, 80, 100], 100), 20);
  assert.equal(cycleValue([500, 1000, 1700, 3000, 5000], 1234), 1700);
  assert.equal(cycleValue([], 7), 7);
});

// Artwork: 0, 1, 2 (one to a line). Theme: 3, 4 / 5, 6 (two to a line). Curtain: 7, 8 / 9, 10. Built by the page's own helper.
const page = customizeLayout([[0, 1, 2], [3, 4, 5, 6], [7, 8, 9, 10]], true);

test("the D-pad walks the three columns", () => {
  assert.equal(gridMove(page, 0, "down"), 1);
  assert.equal(gridMove(page, 2, "down"), 2);
  assert.equal(gridMove(page, 0, "up"), 0);
  assert.equal(gridMove(page, 0, "right"), 3);
  assert.equal(gridMove(page, 2, "right"), 5);
  assert.equal(gridMove(page, 3, "right"), 4);
  assert.equal(gridMove(page, 4, "right"), 7);
  assert.equal(gridMove(page, 7, "left"), 4);
  assert.equal(gridMove(page, 3, "left"), 0);
  assert.equal(gridMove(page, 10, "right"), 10);
  assert.equal(gridMove(page, 4, "down"), 6);
});

test("a column with a single tile still takes the focus", () => {
  const empty = [{ ids: [0, 1, 2], perLine: 1 }, { ids: [3], perLine: 1 }, { ids: [4, 5], perLine: 2 }];
  assert.equal(gridMove(empty, 2, "right"), 3);
  assert.equal(gridMove(empty, 3, "right"), 4);
});

test("the launch curtain's four tiles move every way, with or without a theme (2.2.0 tour)", () => {
  for (const theme of [true, false]) {
    const layout = theme ? page : customizeLayout([[0, 1, 2], [3], [4, 5, 6, 7]], false);
    const [on, logo, lifts, more] = layout[2].ids;
    assert.equal(gridMove(layout, on, "right"), logo);
    assert.equal(gridMove(layout, on, "down"), lifts);
    assert.equal(gridMove(layout, logo, "down"), more);
    assert.equal(gridMove(layout, lifts, "right"), more);
    assert.equal(gridMove(layout, more, "left"), lifts);
    assert.equal(gridMove(layout, more, "up"), logo);
  }
});

test("without a track the Game theme column is one tile to a line", () => {
  const layout = customizeLayout([[0, 1, 2], [3], [4, 5, 6, 7]], false);
  assert.deepEqual(layout.map((column) => column.perLine), [1, 1, 2]);
  assert.equal(gridMove(layout, 3, "right"), 4);
});
