// Core 3.5.0 (tour 7, board T34Activities): six rows that always fit, then the list scrolls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dropRows } from "./dropRows.ts";

const rows = Array.from({ length: 10 }, (_, i) => i);

test("six rows show and the window follows the focus", () => {
  assert.deepEqual(dropRows(rows, 0, 0, 6), { start: 0, showing: [0, 1, 2, 3, 4, 5], more: 4 });
  assert.equal(dropRows(rows, 6, 0, 6).start, 1, "down past the sixth moves the list by one");
  assert.equal(dropRows(rows, 3, 1, 6).start, 1, "inside the window the list stays put");
  assert.equal(dropRows(rows, 0, 4, 6).start, 0);
  assert.deepEqual(dropRows([1, 2], 0, 0, 6), { start: 0, showing: [1, 2], more: 0 });
  assert.equal(dropRows(rows, 2, 0, 3).showing.length, 3, "Tonight's games above take rows away");
});

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the drop keeps six rows, a narrower box, and nothing in the top bar hides", () => {
  const drop = read("../shell/CoreActivities.tsx");
  assert.match(drop, /const VISIBLE_ROWS = 6;/);
  assert.match(drop, /data-core-drop-up/);
  assert.match(drop, /fit \/>/, "X's sheet is only as tall as its choices");
  const css = read("../shell/core-activities.css");
  assert.match(css, /32vw/);
  assert.match(css, /:root\[data-core-drop-up\]/);
  assert.doesNotMatch(read("../music/chip/PlayerChip.tsx"), /useDropState/, "the music mark no longer hides under the box");
});
