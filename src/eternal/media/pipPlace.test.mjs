// Run with: node --experimental-strip-types --test src/eternal/media/pipPlace.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { avoidBox, cornerBox, cornerFor } from "./pipPlace.ts";

const view = { width: 1920, height: 1080 };

test("each context keeps its own corner; an older single corner fills both", () => {
  assert.equal(cornerFor("home", { home: "top-left", game: "bottom-left" }), "top-left");
  assert.equal(cornerFor("game", { home: "top-left", game: "bottom-left" }), "bottom-left");
  assert.equal(cornerFor("game", { home: "top-left" }), "top-left");
  assert.equal(cornerFor("home", null, "top-right"), "top-right");
  assert.equal(cornerFor("home", undefined), "bottom-right");
  assert.equal(cornerFor("home", { home: "sideways" }), "bottom-right");
});

test("the corner box matches Rust's sizes", () => {
  const box = cornerBox("bottom-right", "medium", 16 / 9, view);
  assert.deepEqual(box, { left: 1920 - 24 - 634, top: 1080 - 24 - 356, width: 634, height: 356 });
});

test("nothing in the way: Rust keeps it in its corner", () => {
  assert.equal(avoidBox("bottom-right", "medium", 16 / 9, view, [], null), null);
});

test("the hint bar lifts a bottom corner over it", () => {
  const bar = { left: 0, top: 1000, width: 1920, height: 80 };
  const box = avoidBox("bottom-right", "medium", 16 / 9, view, [], bar);
  assert.ok(box && box.top + box.height <= 1000);
  assert.equal(box.left, 1920 - 24 - 634);
});

test("an Options sheet on the right sends it to the left", () => {
  const sheet = { left: 1300, top: 0, width: 620, height: 1080 };
  const box = avoidBox("bottom-right", "medium", 16 / 9, view, [sheet], null);
  assert.equal(box.left, 24);
});

test("nowhere free: it stays put", () => {
  const all = { left: 0, top: 0, width: 1920, height: 1080 };
  assert.equal(avoidBox("top-left", "small", 16 / 9, view, [all], null), null);
});
