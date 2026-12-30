// Core 4.0.0 (play slice, board M40Map): the controller map. Run with: node --test src/eternal/achievements/controllerMap.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { MAX_PER_SIDE, buttonLabel, mapLines, mapPlaces } from "./controllerMap.ts";

test("a button the game doesn't name is left out, never guessed", () => {
  const lines = mapLines("dualsense", { a: "Jump", lt: "Block", b: "  ", rs: "" }, () => null);
  assert.deepEqual(lines.map((line) => line.control), ["lt", "a"]);
  assert.equal(lines[0].label, "L2");
  assert.equal(lines[1].label, "\u2715");
  assert.equal(lines[1].side, "right");
  assert.deepEqual(mapLines("xbox", {}, () => null), []);
});

test("the D-pad is one line when all four arms do the same thing", () => {
  const same = mapLines("xbox", { up: "Items", down: "Items", left: "Items", right: "Items" }, () => null);
  assert.deepEqual(same.map((line) => [line.control, line.label, line.name]), [["dpad", "D-pad", "Items"]]);
  const apart = mapLines("xbox", { up: "Map", down: "Items" }, () => null);
  assert.deepEqual(apart.map((line) => line.label), ["D-pad up", "D-pad down"]);
});

test("each side holds five lines at most, and labels follow the controller", () => {
  const names = Object.fromEntries(["lt", "lb", "up", "down", "left", "right", "ls", "l3"].map((control, n) => [control, `Name ${n}`]));
  assert.equal(mapLines("xbox", names, () => null).filter((line) => line.side === "left").length, MAX_PER_SIDE);
  assert.equal(buttonLabel("pro3", "a"), "B", "his Pro 3 is in the Nintendo layout");
  assert.equal(buttonLabel("xbox", "lb"), "LB");
});

test("lines point at his picture's spots, and none without a picture", () => {
  const lines = mapLines("dualsense", { a: "Jump" }, (control) => control === "a" ? [500, 300] : null);
  const withPicture = mapPlaces(lines, { src: "x", w: 1000, h: 700 });
  assert.ok(withPicture.box);
  assert.deepEqual(withPicture.places[0].to, [Math.round(withPicture.box.x + 0.5 * withPicture.box.w), Math.round(withPicture.box.y + 300 / 700 * withPicture.box.h)]);
  assert.ok(withPicture.places[0].from[0] > withPicture.places[0].to[0], "a right-side line runs from its text to the picture");
  const without = mapPlaces(lines, null);
  assert.equal(without.box, null);
  assert.equal(without.places[0].to, null);
});
