// Core 2.5.0: Core Control's one-line strip (board T24GameView). Run with: node --test src/eternal/control/strip.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { MORE, stripOf, stripScroll } from "./strip.ts";

const xbox = [["ls", "Left stick"], ["rs", "Right stick"], ["up", "Up"], ["down", "Down"], ["left", "Left"], ["right", "Right"], ["a", "A"], ["b", "B"],
  ["x", "X"], ["y", "Y"], ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"], ["l3", "Left stick press"], ["r3", "Right stick press"],
  ["view", "View"], ["menu", "Menu"], ["capture", "Share"], ["home", "Xbox"]];

test("the rarer buttons wait behind More buttons, so the strip fits one line", () => {
  const strip = stripOf(xbox, false);
  assert.deepEqual(strip.map((chip) => chip.id), ["ls", "rs", "dpad", "a", "b", "x", "y", "lb", "rb", "lt", "rt", "l3", "r3", MORE]);
  assert.equal(strip.at(-1).label, "More buttons");
  const open = stripOf(xbox, true);
  assert.deepEqual(open.slice(-5).map((chip) => chip.id), ["view", "menu", "capture", "home", MORE]);
  assert.equal(open.at(-1).label, "Fewer buttons");
});

test("a pad with no rare buttons has no More chip", () => {
  assert.deepEqual(stripOf([["a", "A"], ["b", "B"]], false).map((chip) => chip.id), ["a", "b"]);
});

test("the strip scrolls just enough to show the focused chip whole", () => {
  assert.equal(stripScroll(0, 1000, 200, 80, 24), 0);
  assert.equal(stripScroll(0, 1000, 950, 80, 24), 54);
  assert.equal(stripScroll(400, 1000, 300, 80, 24), 276);
  assert.equal(stripScroll(400, 1000, 10, 80, 24), 0);
});
