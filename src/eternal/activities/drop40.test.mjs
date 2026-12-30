// Core 4.0.0 (his 3.5.0 tour 4, "Activities: Still bugged"). Run with: node --test src/eternal/activities/drop40.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rowWhen } from "./timeRules.ts";
import { dropItems } from "./dropRows.ts";
import { realClock } from "./clockProbe.ts";
import { newSet, pictureName, PICTURE_TIMES, PICTURE_GAP_MS } from "./dropPictureRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const now = new Date(2026, 11, 29, 23, 30).getTime();
const at = new Date(2026, 11, 29, 23, 18).getTime();

test("in the drop the focused row's time stays short, so its title keeps the room", () => {
  const ago = () => "12 min ago";
  assert.equal(rowWhen(at, now, { format: "12", focused: true, short: true, ago, locale: "en-US" }), "11:18 PM");
  assert.equal(rowWhen(at, now, { format: "12", focused: true, ago, locale: "en-US" }), "11:18 PM · 12 min ago", "the full page keeps how long ago");
  const model = read("./model.tsx");
  assert.match(model, /<RowWhen at=\{notice\.at\} focused=\{focused\} short \/>/, "the drop's two-line rows ask for the short time");
});

test("each day's heading arrives with the row under it", () => {
  const rows = [{ id: "a", heading: "needs" }, { id: "b", heading: "today" }, { id: "c", heading: "today" }, { id: "d", heading: "yesterday" }];
  const items = dropItems(rows, (row) => row.heading);
  assert.deepEqual(items.map((item) => `${item.kind}:${item.row.id}:${item.order}`),
    ["heading:a:0", "row:a:0", "heading:b:1", "row:b:1", "row:c:2", "heading:d:3", "row:d:3"]);
  for (const [index, item] of items.entries()) {
    if (item.kind === "heading") assert.equal(items[index + 1].order, item.order, "a heading and its row share one place in the stagger");
  }
  const drop = read("../shell/CoreActivities.tsx");
  assert.match(drop, /dropItems\(showing, \(row\) => row\.heading\)/);
  assert.match(drop, /"--core-row-i": item\.order/);
  const css = read("../shell/core-activities.css");
  assert.match(css, /> :is\(\.activity-row-frame, \.core-activity-heading\) \{\n\s*animation: core-drop-row-in/);
  assert.match(css, /animation-delay: calc\(var\(--core-stagger\) \* var\(--core-row-i, 0\)\)/);
});

test("the clock probe reads the bar's clock, never the drop's copy of it", () => {
  const node = (inCopy) => ({ inCopy, closest: (selector) => inCopy && selector.includes(".core-drophead") ? {} : null });
  const copy = node(true);
  const real = node(false);
  assert.equal(realClock([copy, real]), real, "the copy comes first in the bar while the drop is drawn");
  assert.equal(realClock([copy]), null);
  const drop = read("../shell/CoreActivities.tsx");
  assert.match(drop, /realClock\(document\.querySelectorAll<HTMLElement>\("\.topbar \.topbar-clock"\)\)/);
  assert.doesNotMatch(drop, /document\.querySelector<HTMLElement>\("\.topbar \.topbar-clock"\)/);
});

test("five pictures of the drop, three opening and two closing, one set a minute", () => {
  assert.equal(PICTURE_TIMES.open.length + PICTURE_TIMES.close.length, 5);
  assert.deepEqual([0, 1, 2].map((i) => pictureName("open", i)), ["1 open +0 ms", "2 open +120 ms", "3 open +330 ms"]);
  assert.deepEqual([0, 1].map((i) => pictureName("close", i)), ["4 close +100 ms", "5 close +300 ms"]);
  assert.equal(newSet(0, 1000), true);
  assert.equal(newSet(1000, 1000 + PICTURE_GAP_MS - 1), false);
  assert.equal(newSet(1000, 1000 + PICTURE_GAP_MS), true);
  // Every name the page sends is one the Rust side keeps (tour_report.rs picture_name_ok: number, open or close, +ms, "ms").
  for (const name of [...PICTURE_TIMES.open.map((_, i) => pictureName("open", i)), ...PICTURE_TIMES.close.map((_, i) => pictureName("close", i))]) {
    assert.match(name, /^[1-5] (open|close) \+\d{1,4} ms$/);
  }
  const report = readFileSync(new URL("../../../src-tauri/src/eternal/tour_report.rs", import.meta.url), "utf8");
  assert.match(report, /pub async fn core_activities_picture/);
  assert.match(report, /Page\.captureScreenshot/);
});
