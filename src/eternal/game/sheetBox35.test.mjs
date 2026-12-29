// Core 3.5.0 (3.4.0 tour note 34): Options with one trailer uses the page's width, or one column when space is short.
// Run with: node --test src/eternal/game/sheetBox35.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sheetBox } from "./sheetBox.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("one narrow trailer: the sheet reaches the page's edge, not the trailer's", () => {
  // Ridge Racer at 1280x720 (1rem = 10.67px): one trailer from 69 to 430.
  const rem = 10.6662;
  const box = sheetBox(700, { left: 69, right: 430, top: 560 }, { width: 1280, height: 720 }, rem);
  assert.equal(Math.round(box.right), Math.round(6.5 * rem));
  assert.ok(1280 - box.right - box.left >= 36 * rem - 1, "at least 36 rem wide");
  assert.equal(box.narrow, false);
});

test("text running far right still leaves 36 rem, and a squeezed sheet takes one column", () => {
  const squeezed = sheetBox(300, { left: 900, right: 1000, top: 560 }, { width: 1280, height: 720 }, 10.6662);
  assert.equal(squeezed.left, 900, "never left of the trailers row");
  assert.equal(squeezed.narrow, true);
  const css = read("./options.css");
  assert.match(css, /\[data-core-sheet-narrow\] \.game-menu-items \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(read("./options.tsx"), /toggleAttribute\("data-core-sheet-narrow", box\.narrow\)/);
});
