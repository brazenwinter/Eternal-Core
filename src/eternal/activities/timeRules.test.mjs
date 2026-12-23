// Core 2.4.0 (2.3.0 tour, T23Activities): real times on rows, day headings, his 12/24-hour clock.
import assert from "node:assert/strict";
import test from "node:test";
import { clockTime, dayKey, dayLabel, daysAgo, headerLines, rowWhen } from "./timeRules.ts";

const now = new Date(2026, 11, 22, 3, 1).getTime();
const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();

test("rows show the clock time in his format", () => {
  assert.equal(clockTime(at(22, 3, 0), "12", "en-US"), "3:00 AM");
  assert.equal(clockTime(at(22, 15, 5), "24", "en-US"), "15:05");
  assert.equal(clockTime(at(21, 23, 40), "12", "en-US"), "11:40 PM");
});

test("only the focused row of today adds how long ago", () => {
  const ago = () => "1 min ago";
  assert.equal(rowWhen(at(22, 3, 0), now, { format: "12", focused: true, ago, locale: "en-US" }), "3:00 AM · 1 min ago");
  assert.equal(rowWhen(at(22, 3, 0), now, { format: "12", focused: false, ago, locale: "en-US" }), "3:00 AM");
  assert.equal(rowWhen(at(21, 23, 40), now, { format: "12", focused: true, ago, locale: "en-US" }), "11:40 PM");
});

test("older rows fall under Yesterday and the day itself", () => {
  assert.equal(daysAgo(at(22, 0, 1), now), 0);
  assert.equal(dayKey(at(22, 0, 1), now), "today");
  assert.equal(dayKey(at(21, 23, 59), now), "yesterday");
  assert.equal(dayKey(at(20, 21, 15), now), "day:2026-12-20");
  assert.equal(dayLabel("yesterday", now), "Yesterday");
  assert.equal(dayLabel("day:2026-12-20", now, "en-US"), "Sun, Dec 20");
  assert.equal(dayLabel("day:2025-12-20", now, "en-US"), "Sat, Dec 20, 2025");
});

test("the header has the big time and the full date", () => {
  assert.deepEqual(headerLines(now, "12", "en-US"), { time: "3:01 AM", date: "Tuesday, December 22" });
});
